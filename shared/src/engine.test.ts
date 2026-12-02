import { describe, expect, it } from "vitest";
import {
  FINISHED,
  FLIP_COOLDOWN_MS,
  RING,
  HOME_COLUMN,
  SAFE_SQUARES,
  START_OFFSET,
  YARD,
  checkFlip,
  globalSquare,
  initialOwner,
  legalMoves,
  move,
  newGame,
  pickAutoMove,
  roll,
  swapOwners,
  tokenPosition,
  type GameState,
} from "./index";

function ok(r: ReturnType<typeof roll>): { state: GameState; events: any[] } {
  if (!r.ok) throw new Error(r.error);
  return r;
}

function withTokens(blue: number[], green: number[], turn: "blue" | "green" = "blue"): GameState {
  const g = newGame(turn);
  g.tokens.blue = blue;
  g.tokens.green = green;
  return g;
}

describe("board geometry", () => {
  it("ring has 52 unique cells, each adjacent to the next", () => {
    expect(RING.length).toBe(52);
    expect(new Set(RING.map((c) => c.join(","))).size).toBe(52);
    for (let i = 0; i < 52; i++) {
      const a = RING[i];
      const b = RING[(i + 1) % 52];
      expect(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]))).toBe(1);
    }
  });
  it("start squares are opposite and safe", () => {
    expect(START_OFFSET.green - START_OFFSET.blue).toBe(26);
    expect(SAFE_SQUARES.has(0) && SAFE_SQUARES.has(26)).toBe(true);
    expect(SAFE_SQUARES.size).toBe(4); // two real starts + two extra stars (fewer than classic Ludo)
    expect(SAFE_SQUARES.has(13) && SAFE_SQUARES.has(39)).toBe(true);
  });
  it("home columns don't overlap the ring", () => {
    const ring = new Set(RING.map((c) => c.join(",")));
    for (const col of Object.values(HOME_COLUMN)) {
      expect(col.length).toBe(5);
      for (const c of col) expect(ring.has(c.join(","))).toBe(false);
    }
  });
  it("last ring cell of each colour sits next to its home column", () => {
    const blueLast = RING[globalSquare("blue", 50)!];
    expect(blueLast).toEqual([0, 7]);
    const greenLast = RING[globalSquare("green", 50)!];
    expect(greenLast).toEqual([14, 7]);
    expect(tokenPosition("blue", 51, 0)).toEqual({ x: 1.5, y: 7.5 });
    expect(tokenPosition("green", 51, 0)).toEqual({ x: 13.5, y: 7.5 });
  });
});

describe("dice and leaving home", () => {
  it("only a 6 releases a token from the yard", () => {
    expect(legalMoves([YARD, YARD, YARD, YARD], 5)).toEqual([]);
    expect(legalMoves([YARD, YARD, YARD, YARD], 6)).toEqual([0, 1, 2, 3]);
  });
  it("no legal move passes the turn", () => {
    const r = ok(roll(newGame(), 3));
    expect(r.state.turn).toBe("green");
    expect(r.state.dice).toBeNull();
    expect(r.events.map((e) => e.type)).toEqual(["rolled", "no_move", "turn"]);
  });
  it("a six with a legal move waits for a token choice", () => {
    const r = ok(roll(newGame(), 6));
    expect(r.state.dice).toBe(6);
    expect(r.state.legal).toEqual([0, 1, 2, 3]);
  });
  it("a six that cannot move still grants another roll", () => {
    const s = withTokens([55, FINISHED, FINISHED, FINISHED], [YARD, YARD, YARD, YARD]);
    const r = ok(roll(s, 6));
    expect(r.state.turn).toBe("blue");
    expect(r.state.dice).toBeNull();
    expect(r.state.sixStreak).toBe(1);
  });
  it("rejects bad values and double rolls", () => {
    expect(roll(newGame(), 7).ok).toBe(false);
    expect(roll(newGame(), 0).ok).toBe(false);
    const pending = ok(roll(newGame(), 6)).state;
    expect(roll(pending, 2).ok).toBe(false);
  });
});

describe("movement", () => {
  it("six releases a token to the start square and gives another roll", () => {
    const s = ok(roll(newGame(), 6)).state;
    const r = ok(move(s, 0));
    expect(r.state.tokens.blue[0]).toBe(0);
    expect(r.state.turn).toBe("blue");
    expect(r.state.dice).toBeNull();
  });
  it("non-six move passes the turn", () => {
    const s = ok(roll(withTokens([10, YARD, YARD, YARD], [YARD, YARD, YARD, YARD]), 3)).state;
    const r = ok(move(s, 0));
    expect(r.state.tokens.blue[0]).toBe(13);
    expect(r.state.turn).toBe("green");
  });
  it("rejects illegal token choice and moves without a roll", () => {
    const s = withTokens([10, YARD, YARD, YARD], [YARD, YARD, YARD, YARD]);
    expect(move(s, 0).ok).toBe(false);
    const rolled = ok(roll(s, 3)).state;
    expect(move(rolled, 1).ok).toBe(false);
    expect(move(rolled, 9).ok).toBe(false);
  });
  it("requires an exact roll to finish", () => {
    expect(legalMoves([54, YARD, YARD, YARD], 3)).toEqual([]);
    expect(legalMoves([54, YARD, YARD, YARD], 2)).toEqual([0]);
    expect(legalMoves([FINISHED, YARD, YARD, YARD], 1)).toEqual([]);
  });
  it("enters the home column after ring step 50", () => {
    const s = ok(roll(withTokens([49, YARD, YARD, YARD], [YARD, YARD, YARD, YARD]), 3)).state;
    const r = ok(move(s, 0));
    expect(r.state.tokens.blue[0]).toBe(52);
    expect(globalSquare("blue", 52)).toBeNull();
  });
  it("reaching home gives another roll", () => {
    const s = ok(roll(withTokens([54, YARD, YARD, YARD], [YARD, YARD, YARD, YARD]), 2)).state;
    const r = ok(move(s, 0));
    expect(r.state.tokens.blue[0]).toBe(FINISHED);
    expect(r.state.turn).toBe("blue");
    expect(r.events.some((e) => e.type === "home")).toBe(true);
  });
});

describe("capture and safe squares", () => {
  // blue p=14 -> global 14 ; green p=40 -> global (26+40)%52 = 14
  it("captures an opponent on a non-safe square and grants another roll", () => {
    const s = ok(roll(withTokens([11, YARD, YARD, YARD], [40, YARD, YARD, YARD]), 3)).state;
    const r = ok(move(s, 0));
    expect(r.state.tokens.green[0]).toBe(YARD);
    expect(r.state.turn).toBe("blue");
    expect(r.events.some((e) => e.type === "captured")).toBe(true);
  });
  it("does not capture on a safe star square", () => {
    // blue p=13 -> global 13 (safe star). green p=39 -> global 65%52=13
    const s = ok(roll(withTokens([10, YARD, YARD, YARD], [39, YARD, YARD, YARD]), 3)).state;
    const r = ok(move(s, 0));
    expect(r.state.tokens.green[0]).toBe(39);
    expect(r.state.turn).toBe("green");
  });
  it("squares that used to be safe stars (8) are now capturable", () => {
    // blue p=8 -> global 8. green p=34 -> global 60%52=8
    const s = ok(roll(withTokens([5, YARD, YARD, YARD], [34, YARD, YARD, YARD]), 3)).state;
    const r = ok(move(s, 0));
    expect(r.state.tokens.green[0]).toBe(YARD);
    expect(r.state.turn).toBe("blue");
  });
  it("stacking gives no protection: landing captures every token on the square, for one extra roll", () => {
    const s = ok(roll(withTokens([11, YARD, YARD, YARD], [40, 40, YARD, YARD]), 3)).state;
    const r = ok(move(s, 0));
    expect(r.state.tokens.green).toEqual([YARD, YARD, YARD, YARD]);
    expect(r.events.filter((e) => e.type === "captured").length).toBe(2);
    expect(r.events.filter((e) => e.type === "turn").length).toBe(1);
    expect(r.state.turn).toBe("blue");
  });
  it("does not capture on the opponent's start square", () => {
    // green start global 26; blue p=26 -> global 26 (safe). green token p=0 sits there.
    const s = ok(roll(withTokens([23, YARD, YARD, YARD], [0, YARD, YARD, YARD]), 3)).state;
    const r = ok(move(s, 0));
    expect(r.state.tokens.green[0]).toBe(0);
  });
  it("never captures tokens in a home column", () => {
    const s = ok(roll(withTokens([48, YARD, YARD, YARD], [51, YARD, YARD, YARD]), 2)).state;
    const r = ok(move(s, 0));
    expect(r.state.tokens.green[0]).toBe(51);
  });
  it("a captured token needs a six to re-enter", () => {
    const s = ok(roll(withTokens([11, YARD, YARD, YARD], [40, YARD, YARD, YARD]), 3)).state;
    const after = ok(move(s, 0)).state;
    expect(legalMoves(after.tokens.green, 4)).toEqual([]);
  });
});

describe("three sixes", () => {
  it("third consecutive six forfeits the turn", () => {
    let s = withTokens([5, YARD, YARD, YARD], [YARD, YARD, YARD, YARD]);
    s = ok(move(ok(roll(s, 6)).state, 0)).state; // 6 -> p11, bonus
    expect(s.sixStreak).toBe(1);
    s = ok(move(ok(roll(s, 6)).state, 0)).state; // 6 -> p17, bonus
    expect(s.sixStreak).toBe(2);
    const r = ok(roll(s, 6));
    expect(r.state.turn).toBe("green");
    expect(r.state.dice).toBeNull();
    expect(r.state.sixStreak).toBe(0);
    expect(r.events.some((e) => e.type === "three_sixes")).toBe(true);
    expect(r.state.tokens.blue[0]).toBe(17); // nothing moved
  });
  it("a non-six roll resets the streak", () => {
    let s = withTokens([5, YARD, YARD, YARD], [YARD, YARD, YARD, YARD]);
    s = ok(move(ok(roll(s, 6)).state, 0)).state;
    s = ok(roll(s, 2)).state;
    expect(s.sixStreak).toBe(0);
  });
  it("capture bonus after a non-six keeps the streak at zero", () => {
    const s = ok(roll(withTokens([11, YARD, YARD, YARD], [40, YARD, YARD, YARD]), 3)).state;
    const after = ok(move(s, 0)).state;
    expect(after.sixStreak).toBe(0);
    expect(after.turn).toBe("blue");
  });
});

describe("winning", () => {
  it("wins when the fourth token finishes and ends the game", () => {
    const s = ok(roll(withTokens([FINISHED, FINISHED, FINISHED, 55], [10, YARD, YARD, YARD]), 1)).state;
    const r = ok(move(s, 3));
    expect(r.state.phase).toBe("finished");
    expect(r.state.winner).toBe("blue");
    expect(roll(r.state, 3).ok).toBe(false);
    expect(move(r.state, 0).ok).toBe(false);
  });
});

describe("auto-play", () => {
  it("picks the furthest-advanced legal token", () => {
    const s = ok(roll(withTokens([3, 20, 7, YARD], [YARD, YARD, YARD, YARD]), 4)).state;
    expect(pickAutoMove(s)).toBe(1);
  });
  it("returns null with nothing pending", () => {
    expect(pickAutoMove(newGame())).toBeNull();
  });
});

describe("flip", () => {
  const base = {
    role: "B" as const,
    status: "playing" as const,
    paused: false,
    flipping: false,
    locked: false,
    movePending: false,
    lastFlipAt: null,
    now: 100_000,
  };
  it("swaps ownership but never touches tokens", () => {
    const g = withTokens([3, 20, FINISHED, YARD], [51, 0, YARD, 13]);
    const snapshot = JSON.stringify(g.tokens);
    const o = swapOwners(initialOwner());
    expect(o).toEqual({ A: "green", B: "blue" });
    expect(swapOwners(o)).toEqual(initialOwner());
    expect(JSON.stringify(g.tokens)).toBe(snapshot);
  });
  it("only player B may flip", () => {
    expect(checkFlip({ ...base, role: "A" }).ok).toBe(false);
    expect(checkFlip(base).ok).toBe(true);
  });
  it("enforces the 10s cooldown from the accepted time", () => {
    const r = checkFlip({ ...base, lastFlipAt: base.now - 4_000 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.retryInMs).toBe(FLIP_COOLDOWN_MS - 4_000);
    expect(checkFlip({ ...base, lastFlipAt: base.now - FLIP_COOLDOWN_MS }).ok).toBe(true);
  });
  it("is blocked while paused, flipping, locked, pending a move, or not playing", () => {
    expect(checkFlip({ ...base, paused: true }).ok).toBe(false);
    expect(checkFlip({ ...base, flipping: true }).ok).toBe(false);
    expect(checkFlip({ ...base, locked: true }).ok).toBe(false);
    expect(checkFlip({ ...base, movePending: true }).ok).toBe(false);
    expect(checkFlip({ ...base, status: "finished" }).ok).toBe(false);
    expect(checkFlip({ ...base, status: "waiting" }).ok).toBe(false);
  });
  it("the turn stays with the colour, so a flip hands it to the other human", () => {
    const g = newGame("blue");
    const before = initialOwner();
    const after = swapOwners(before);
    const humanBefore = before.A === g.turn ? "A" : "B";
    const humanAfter = after.A === g.turn ? "A" : "B";
    expect(humanBefore).toBe("A");
    expect(humanAfter).toBe("B");
  });
});
