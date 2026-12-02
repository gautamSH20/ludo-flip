import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as connect, type Socket } from "socket.io-client";
import type { AddressInfo } from "node:net";
import type { Ack, RoomView, Session } from "@ludo/shared";
import { createGameServer } from "./app";

let server: ReturnType<typeof createGameServer>;
let url = "";
const sockets: Socket[] = [];

beforeAll(async () => {
  server = createGameServer({ rng: () => 3 });
  await new Promise<void>((r) => server.httpServer.listen(0, r));
  url = `http://localhost:${(server.httpServer.address() as AddressInfo).port}`;
});
afterAll(() => {
  sockets.forEach((s) => s.close());
  server.io.close();
  server.httpServer.close();
});

function client() {
  const s = connect(url, { transports: ["websocket"], forceNew: true });
  sockets.push(s);
  const states: RoomView[] = [];
  const names: string[] = [];
  s.on("room_state", (v) => states.push(v));
  for (const n of ["flip_started", "flip_completed", "player_joined", "player_disconnected", "player_reconnected", "game_start"])
    s.on(n, () => names.push(n));
  return { s, states, names, last: () => states[states.length - 1] };
}
const emit = <T = {}>(s: Socket, ev: string, payload?: unknown) =>
  new Promise<Ack<T>>((res) => (payload === undefined ? s.emit(ev, res) : s.emit(ev, payload, res)));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 3000) => {
  const t = Date.now();
  while (!fn()) {
    if (Date.now() - t > ms) throw new Error("timeout waiting for condition");
    await wait(15);
  }
};

describe("two real clients", () => {
  it("create, join, reject third and invalid codes, play, flip, reconnect", async () => {
    const a = client();
    const b = client();
    const c = client();

    const created = await emit<{ session: Session }>(a.s, "create_room", { name: "Alice" });
    expect(created.ok).toBe(true);
    const code = (created as any).session.code as string;
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]{6}$/);

    expect(await emit(b.s, "join_room", { code: "ZZZZZZ" })).toMatchObject({ ok: false, error: "Invalid room code" });
    const joined = await emit<{ session: Session }>(b.s, "join_room", { code: code.toLowerCase(), name: "Bob" });
    expect(joined.ok).toBe(true);
    expect(await emit(c.s, "join_room", { code })).toMatchObject({ ok: false, error: "Room is full" });
    await until(() => a.names.includes("player_joined"));

    // Only the host can start; both see the same state.
    expect(await emit(b.s, "start_game")).toMatchObject({ ok: false });
    expect((await emit(a.s, "start_game")).ok).toBe(true);
    await until(() => a.last()?.status === "playing" && b.last()?.status === "playing");
    expect(a.last().you).toBe("A");
    expect(b.last().you).toBe("B");
    expect(a.last().owner).toEqual({ A: "blue", B: "green" });

    // Turn enforcement and server-side dice.
    expect(await emit(b.s, "roll_dice")).toMatchObject({ ok: false, error: "Not your turn" });
    expect((await emit(a.s, "roll_dice")).ok).toBe(true);
    await until(() => b.last().lastRoll?.value === 3);
    expect(b.last().game.turn).toBe("green"); // roll 3: no move, passes
    await wait(1900);

    // Flip: A is rejected, B accepted, both clients get the transition.
    expect(await emit(a.s, "flip_request")).toMatchObject({ ok: false, error: "Only Player B can flip" });
    expect((await emit(b.s, "flip_request")).ok).toBe(true);
    await until(() => a.names.includes("flip_started") && b.names.includes("flip_started"));
    expect(a.last().flipping).toBe(true);
    expect(await emit(a.s, "roll_dice")).toMatchObject({ ok: false });
    await until(() => a.names.includes("flip_completed") && b.names.includes("flip_completed"), 4000);
    expect(a.last().owner).toEqual({ A: "green", B: "blue" });
    expect(b.last().owner).toEqual({ A: "green", B: "blue" });
    expect(a.last().flipping).toBe(false);

    // Cooldown rejected by the server...
    expect(await emit(b.s, "flip_request")).toMatchObject({ ok: false, error: "Flip is on cooldown" });

    // ...and a browser refresh (new socket, resume with the saved token) does not reset it.
    const lastFlipAt = b.last().lastFlipAt;
    b.s.close();
    await until(() => a.last().paused === true);
    expect(a.last().players.B?.connected).toBe(false);
    const b2 = client();
    const bs = (joined as any).session as Session;
    expect((await emit(b2.s, "resume_session", { code: bs.code, token: bs.token })).ok).toBe(true);
    await until(() => b2.last()?.paused === false);
    expect(b2.last().lastFlipAt).toBe(lastFlipAt);
    expect(b2.last().you).toBe("B");
    expect(await emit(b2.s, "flip_request")).toMatchObject({ ok: false, error: "Flip is on cooldown" });
    await until(() => a.names.includes("player_reconnected"));

    // Bad token cannot hijack the seat.
    const evil = client();
    expect(await emit(evil.s, "resume_session", { code: bs.code, token: "nope" })).toMatchObject({ ok: false });
  }, 20_000);
});
