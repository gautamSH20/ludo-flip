import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FLIP_COOLDOWN_MS, FLIP_OVERLAY_MS, TURN_TIMEOUT_MS } from "@ludo/shared";
import { Room, EMPTY_ROOM_TTL_MS } from "./room";

function setup(rolls: number[] = []) {
  const queue = [...rolls];
  const events: string[] = [];
  let expired: string | null = null;
  const room = new Room(
    "ABC234",
    "Alice",
    {
      onUpdate: () => {},
      onEvent: (n) => events.push(n),
      onExpire: (_r, reason) => (expired = reason),
    },
    () => queue.shift() ?? 3,
  );
  room.join("Bob");
  room.connect("A", "sa");
  room.connect("B", "sb");
  return { room, events, push: (...v: number[]) => queue.push(...v), expired: () => expired };
}

const settle = () => vi.advanceTimersByTime(2000);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("room setup", () => {
  it("rejects a third player and blocks start until both are connected", () => {
    const room = new Room("X", "A", { onUpdate() {}, onEvent() {}, onExpire() {} });
    expect(room.start("A")).toMatchObject({ ok: false });
    room.join("B");
    expect("error" in room.join("C")).toBe(true);
    room.connect("A", "1");
    expect(room.start("A")).toMatchObject({ ok: false });
    room.connect("B", "2");
    expect(room.start("B")).toMatchObject({ ok: false });
    expect(room.start("A").ok).toBe(true);
  });

  it("host (blue) rolls first; the other player cannot roll", () => {
    const { room } = setup([6]);
    room.start("A");
    expect(room.roll("B")).toMatchObject({ ok: false, error: "Not your turn" });
    expect(room.roll("A").ok).toBe(true);
    expect(room.roll("A")).toMatchObject({ ok: false }); // locked / pending
  });

  it("rejects illegal token moves", () => {
    const { room } = setup([6]);
    room.start("A");
    room.roll("A");
    settle();
    expect(room.move("B", 0)).toMatchObject({ ok: false });
    expect(room.move("A", 9)).toMatchObject({ ok: false });
    expect(room.move("A", 0).ok).toBe(true);
    expect(room.game.tokens.blue[0]).toBe(0);
  });
});

describe("flip", () => {
  it("only B can flip, and it swaps ownership without touching tokens", () => {
    const { room, events } = setup([6]);
    room.start("A");
    room.roll("A");
    settle();
    room.move("A", 0); // blue token 0 on start; A rolls again
    settle();
    const tokensBefore = JSON.stringify(room.game.tokens);

    expect(room.flip("A")).toMatchObject({ ok: false, error: "Only Player B can flip" });
    const t0 = Date.now();
    expect(room.flip("B").ok).toBe(true);
    expect(room.flipping).toBe(true);
    expect(room.roll("A")).toMatchObject({ ok: false }); // controls locked
    expect(room.flip("B")).toMatchObject({ ok: false }); // no double flip

    vi.advanceTimersByTime(FLIP_OVERLAY_MS);
    expect(room.flipping).toBe(false);
    expect(room.owner).toEqual({ A: "green", B: "blue" });
    expect(JSON.stringify(room.game.tokens)).toBe(tokensBefore);
    expect(room.game.turn).toBe("blue"); // turn stays with the colour...
    expect(room.roll("A")).toMatchObject({ ok: false, error: "Not your turn" }); // ...so B rolls now
    expect(room.roll("B").ok).toBe(true);
    expect(events).toContain("flip_started");
    expect(events).toContain("flip_completed");
    expect(room.lastFlipAt).toBe(t0);
  });

  it("enforces the 10 second cooldown on the server, measured from acceptance", () => {
    const { room } = setup();
    room.start("A");
    expect(room.flip("B").ok).toBe(true);
    vi.advanceTimersByTime(FLIP_OVERLAY_MS);
    const second = room.flip("B");
    expect(second.ok).toBe(false);
    expect(second.retryInMs).toBe(FLIP_COOLDOWN_MS - FLIP_OVERLAY_MS);
    vi.advanceTimersByTime(FLIP_COOLDOWN_MS - FLIP_OVERLAY_MS);
    expect(room.flip("B").ok).toBe(true);
  });

  it("is rejected while a rolled move is pending", () => {
    const { room } = setup([6]);
    room.start("A");
    room.roll("A");
    settle();
    expect(room.flip("B")).toMatchObject({ ok: false, error: "Finish the current move first" });
  });

  it("is rejected during an animation lock and when paused", () => {
    const { room } = setup([2]);
    room.start("A");
    room.roll("A"); // roll animation lock
    expect(room.flip("B")).toMatchObject({ ok: false });
    settle();
    room.disconnect("A", "sa");
    expect(room.flip("B")).toMatchObject({ ok: false, error: "Game is paused" });
  });

  it("is rejected after the game is over", () => {
    const { room } = setup();
    room.start("A");
    room.exit("A");
    expect(room.flip("B")).toMatchObject({ ok: false });
  });

  it("gives the new owner a fresh full turn timer", () => {
    const { room } = setup();
    room.start("A");
    vi.advanceTimersByTime(TURN_TIMEOUT_MS - 1000);
    room.flip("B");
    expect(room.view("A").turnDeadline).toBeNull(); // paused during overlay
    vi.advanceTimersByTime(FLIP_OVERLAY_MS);
    const v = room.view("B");
    expect(v.turnDeadline! - Date.now()).toBe(TURN_TIMEOUT_MS);
  });
});

describe("turn timer", () => {
  it("auto-rolls and auto-moves on timeout, counting a missed turn", () => {
    const { room } = setup([4]);
    room.start("A");
    vi.advanceTimersByTime(TURN_TIMEOUT_MS + 10);
    expect(room.missed.A).toBe(1);
    expect(room.lastRoll?.value).toBe(4);
    expect(room.game.turn).toBe("green"); // no legal move with a 4 -> passed
  });

  it("auto-plays a legal move after an auto-roll", () => {
    const { room } = setup([6]);
    room.start("A");
    vi.advanceTimersByTime(TURN_TIMEOUT_MS + 10);
    expect(room.game.dice).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(room.game.tokens.blue[0]).toBe(0);
  });

  it("forfeits after three missed turns in a row; a manual action resets the count", () => {
    const { room } = setup();
    room.start("A");
    vi.advanceTimersByTime(TURN_TIMEOUT_MS + 10); // A misses (roll 3, pass)
    expect(room.missed.A).toBe(1);
    settle();
    expect(room.roll("B").ok).toBe(true); // B rolls 3, no move, passes back to A
    settle();
    vi.advanceTimersByTime(TURN_TIMEOUT_MS + 10); // A misses again
    expect(room.missed.A).toBe(2);
    settle();
    expect(room.roll("B").ok).toBe(true);
    settle();
    expect(room.roll("A").ok).toBe(true); // manual action resets
    expect(room.missed.A).toBe(0);
    settle();
    for (let i = 0; i < 6 && room.status === "playing"; i++) vi.advanceTimersByTime(TURN_TIMEOUT_MS + 10);
    expect(room.status).toBe("finished");
    expect(room.endReason).toBe("Opponent was inactive");
  });
});

describe("disconnects", () => {
  it("pauses on disconnect and resumes with the remaining time on reconnect", () => {
    const { room, events } = setup();
    room.start("A");
    vi.advanceTimersByTime(5000);
    room.disconnect("B", "sb");
    expect(room.paused).toBe(true);
    expect(events).toContain("player_disconnected");
    vi.advanceTimersByTime(60_000); // nothing auto-plays while paused
    expect(room.missed.A).toBe(0);
    expect(room.roll("A")).toMatchObject({ ok: false, error: "Game is paused" });
    room.connect("B", "sb2");
    expect(room.paused).toBe(false);
    expect(room.view("A").turnDeadline! - Date.now()).toBe(TURN_TIMEOUT_MS - 5000);
  });

  it("ignores disconnects from a stale socket", () => {
    const { room } = setup();
    room.start("A");
    room.connect("B", "sb-new");
    room.disconnect("B", "sb");
    expect(room.paused).toBe(false);
  });

  it("expires the room when nobody is connected for five minutes", () => {
    const { room, expired } = setup();
    room.start("A");
    room.disconnect("A", "sa");
    room.disconnect("B", "sb");
    vi.advanceTimersByTime(EMPTY_ROOM_TTL_MS + 10);
    expect(expired()).toBe("Room expired");
  });
});

describe("exit and rematch", () => {
  it("exit forfeits to the opponent", () => {
    const { room } = setup();
    room.start("A");
    room.exit("B");
    expect(room.status).toBe("finished");
    expect(room.winnerRole).toBe("A");
    expect(room.requestRematch("A")).toMatchObject({ ok: false });
  });

  it("rematch needs both players and resets ownership, board and cooldown", () => {
    const { room } = setup();
    room.start("A");
    room.flip("B");
    vi.advanceTimersByTime(FLIP_OVERLAY_MS);
    expect(room.owner.A).toBe("green");
    for (let i = 0; i < 6 && room.status === "playing"; i++) vi.advanceTimersByTime(TURN_TIMEOUT_MS + 10);
    expect(room.status).toBe("finished");
    room.requestRematch("A");
    expect(room.status).toBe("finished");
    room.requestRematch("B");
    expect(room.status).toBe("playing");
    expect(room.owner).toEqual({ A: "blue", B: "green" });
    expect(room.lastFlipAt).toBeNull();
    expect(room.game.turn).toBe("blue");
  });
});

describe("play clock and dice stages", () => {
  const stageOf = (room: Room) => {
    const d = room.view("A").dice;
    return d.stages.findIndex((st) => st.untilMs === null || d.elapsedMs < st.untilMs);
  };

  it("starts at the opening stage and advances on active play time", () => {
    const { room } = setup();
    room.start("A");
    expect(stageOf(room)).toBe(0);
    // Both players keep acting (so nobody is forfeited for inactivity).
    for (let t = 0; t < 130_000; t += 11_000) {
      vi.advanceTimersByTime(11_000);
      room.roll(room.roleOfColour(room.game.turn));
      if (t < 100_000) expect(stageOf(room)).toBe(0);
    }
    expect(room.status).toBe("playing");
    expect(room.playMs()).toBeGreaterThan(120_000);
    expect(stageOf(room)).toBe(1);
  });

  it("does not count paused time or the flip overlay", () => {
    const { room } = setup();
    room.start("A");
    vi.advanceTimersByTime(60_000);
    room.disconnect("B", "sb");
    vi.advanceTimersByTime(10 * 60_000); // long disconnect
    expect(room.playMs()).toBe(60_000);
    expect(room.view("A").dice.running).toBe(false);
    room.connect("B", "sb2");
    room.flip("B");
    vi.advanceTimersByTime(FLIP_OVERLAY_MS);
    expect(room.playMs()).toBe(60_000);
    vi.advanceTimersByTime(5_000);
    expect(room.playMs()).toBe(65_000);
  });

  it("passes the same play time to the dice for either player", () => {
    const seen: number[] = [];
    const room = new Room("ABC234", "A", { onUpdate() {}, onEvent() {}, onExpire() {} }, (ms) => (seen.push(ms), 3));
    room.join("B");
    room.connect("A", "1");
    room.connect("B", "2");
    room.start("A");
    vi.advanceTimersByTime(130_000); // A times out -> auto roll at stage 2 time
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]).toBeGreaterThanOrEqual(15_000);
  });

  it("logs a match summary when a match ends", () => {
    const logs: any[] = [];
    const room = new Room("ABC234", "A", { onUpdate() {}, onEvent() {}, onExpire() {}, onMatchEnd: (s) => logs.push(s) }, () => 6);
    room.join("B");
    room.connect("A", "1");
    room.connect("B", "2");
    room.start("A");
    vi.advanceTimersByTime(1000);
    room.exit("B");
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ event: "match_end", completed: false, winnerRole: "A", durationMs: 1000, inTargetWindow: false });
  });
});
