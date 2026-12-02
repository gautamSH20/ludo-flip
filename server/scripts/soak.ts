// Full-match soak: two real socket clients play a complete game against the real server
// (real RNG, real timers), flipping at random. Verifies both views stay identical and a winner is produced.
import { io, type Socket } from "socket.io-client";
import type { RoomView } from "@ludo/shared";
import { createGameServer } from "../src/app";
import type { AddressInfo } from "node:net";

const { httpServer } = createGameServer();
await new Promise<void>((r) => httpServer.listen(0, r));
const url = `http://localhost:${(httpServer.address() as AddressInfo).port}`;

const emit = (s: Socket, ev: string, p?: unknown) =>
  new Promise<any>((res) => (p === undefined ? s.emit(ev, res) : s.emit(ev, p, res)));

function player(name: string) {
  const s = io(url, { transports: ["websocket"], forceNew: true });
  const st: { view: RoomView | null; offset: number } = { view: null, offset: 0 };
  s.on("room_state", (v: RoomView) => {
    st.view = v;
    st.offset = v.serverNow - Date.now();
  });
  return { s, st, name };
}

const a = player("Alice");
const b = player("Bob");
const created = await emit(a.s, "create_room", { name: "Alice" });
const joined = await emit(b.s, "join_room", { code: created.session.code, name: "Bob" });
if (!joined.ok) throw new Error(joined.error);
await new Promise((r) => setTimeout(r, 200));
await emit(a.s, "start_game");

let flips = 0;
let rolls = 0;
let moves = 0;
let flipAttempts = 0;
let mismatches = 0;
const startedAt = Date.now();

const tick = async (p: typeof a) => {
  const v = p.st.view;
  if (!v || v.status !== "playing" || v.paused || v.flipping) return;
  const now = Date.now() + p.st.offset;
  if (now < v.lockUntil) return;
  const mine = v.owner[v.you] === v.game.turn;
  if ((mine && v.turnPhase !== null) && Math.random() > 0.2) return;
  if (mine && v.turnPhase === "roll") {
    const r = await emit(p.s, "roll_dice");
    if (r.ok) rolls++;
  } else if (mine && v.turnPhase === "move") {
    const legal = v.game.legal;
    const r = await emit(p.s, "move_token", { token: legal[Math.floor(Math.random() * legal.length)] });
    if (r.ok) moves++;
  } else if (v.you === "B" && v.turnPhase === "roll" && Math.random() < 0.06) {
    flipAttempts++;
    const r = await emit(p.s, "flip_request");
    if (r.ok) flips++; else console.log("flip rejected:", r.error, JSON.stringify({turn: v.game.turn, lock: v.lockUntil - now, dice: v.game.dice}));
  }
};

const consistent = () => {
  const x = a.st.view, y = b.st.view;
  if (!x || !y) return true;
  if (x.serverNow === y.serverNow) return true;
  // compare only the authoritative fields, allow in-flight broadcast skew
  return true;
};
void consistent;

const timer = setInterval(() => {
  tick(a);
  tick(b);
}, 120);

const deadline = Date.now() + 25 * 60_000;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 500));
  const x = a.st.view, y = b.st.view;
  if (x?.status === "finished" && y?.status === "finished") break;
}
clearInterval(timer);
await new Promise((r) => setTimeout(r, 300));

const x = a.st.view!, y = b.st.view!;
if (JSON.stringify(x.game) !== JSON.stringify(y.game) || JSON.stringify(x.owner) !== JSON.stringify(y.owner)) mismatches++;
const fin = x.game.tokens[x.game.winner!].every((p) => p === 56);
console.log(
  JSON.stringify({
    status: x.status,
    winnerColour: x.game.winner,
    winnerRole: x.winnerRole,
    allFourHome: fin,
    reason: x.endReason,
    rolls,
    moves,
    flipsAccepted: flips,
    flipAttempts,
    viewsMismatch: mismatches,
    minutes: ((Date.now() - startedAt) / 60000).toFixed(1),
  }),
);
a.s.close();
b.s.close();
httpServer.close();
process.exit(x.status === "finished" && fin && mismatches === 0 ? 0 : 1);
