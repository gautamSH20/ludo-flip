import {
  type Color,
  type GameEvent,
  type GameState,
  type Progress,
  type Result,
  otherColor,
} from "./types";

export const TRACK_LEN = 52;
export const YARD = -1;
export const LAST_RING = 50;
export const FINISHED = 56;
export const TOKENS_PER_COLOR = 4;

/** Global ring index of each colour's start square. Blue and green are opposite. */
export const START_OFFSET: Record<Color, number> = { blue: 0, green: 26 };

/** Fewer safe squares for a more aggressive game: Blue start (0), Green start (26), plus two extra stars at the quarter points (13, 39). */
export const SAFE_SQUARES: ReadonlySet<number> = new Set([0, 26, 13, 39]);

/** Global ring index for a token progress, or null when not on the shared ring. */
export function globalSquare(color: Color, p: Progress): number | null {
  if (p < 0 || p > LAST_RING) return null;
  return (START_OFFSET[color] + p) % TRACK_LEN;
}

export function isSafe(globalIdx: number): boolean {
  return SAFE_SQUARES.has(globalIdx);
}

export function newGame(first: Color = "blue"): GameState {
  return {
    phase: "playing",
    tokens: {
      blue: Array(TOKENS_PER_COLOR).fill(YARD),
      green: Array(TOKENS_PER_COLOR).fill(YARD),
    },
    turn: first,
    dice: null,
    legal: [],
    sixStreak: 0,
    winner: null,
  };
}

export function legalMoves(tokens: Progress[], roll: number): number[] {
  const out: number[] = [];
  tokens.forEach((p, i) => {
    if (p === FINISHED) return;
    if (p === YARD) {
      if (roll === 6) out.push(i);
      return;
    }
    if (p + roll <= FINISHED) out.push(i);
  });
  return out;
}

function clone(s: GameState): GameState {
  return {
    ...s,
    tokens: { blue: [...s.tokens.blue], green: [...s.tokens.green] },
    legal: [...s.legal],
  };
}

function passTurn(s: GameState, events: GameEvent[]) {
  s.turn = otherColor(s.turn);
  s.dice = null;
  s.legal = [];
  s.sixStreak = 0;
  events.push({ type: "turn", color: s.turn, reason: "pass" });
}

/** Apply a dice roll (value supplied by the caller / server RNG). */
export function roll(state: GameState, value: number): Result {
  if (state.phase !== "playing") return { ok: false, error: "Game is not active" };
  if (state.dice !== null) return { ok: false, error: "Move already pending" };
  if (!Number.isInteger(value) || value < 1 || value > 6) return { ok: false, error: "Bad dice value" };

  const s = clone(state);
  const color = s.turn;
  const events: GameEvent[] = [{ type: "rolled", color, value }];

  s.sixStreak = value === 6 ? s.sixStreak + 1 : 0;

  if (s.sixStreak >= 3) {
    events.push({ type: "three_sixes", color });
    passTurn(s, events);
    return { ok: true, state: s, events };
  }

  const legal = legalMoves(s.tokens[color], value);
  if (legal.length === 0) {
    events.push({ type: "no_move", color });
    if (value === 6) {
      // A six always grants another roll, even if nothing could move.
      s.dice = null;
      s.legal = [];
      events.push({ type: "turn", color, reason: "bonus" });
    } else {
      passTurn(s, events);
    }
    return { ok: true, state: s, events };
  }

  s.dice = value;
  s.legal = legal;
  return { ok: true, state: s, events };
}

/** Move the chosen token using the pending roll. */
export function move(state: GameState, token: number): Result {
  if (state.phase !== "playing") return { ok: false, error: "Game is not active" };
  if (state.dice === null) return { ok: false, error: "Roll first" };
  if (!state.legal.includes(token)) return { ok: false, error: "Illegal move" };

  const s = clone(state);
  const color = s.turn;
  const opp = otherColor(color);
  const rolled = s.dice as number;
  const events: GameEvent[] = [];

  const from = s.tokens[color][token];
  const to = from === YARD ? 0 : from + rolled;
  s.tokens[color][token] = to;
  events.push({ type: "moved", color, token, from, to });

  let captured = false;
  const g = globalSquare(color, to);
  if (g !== null && !isSafe(g)) {
    s.tokens[opp].forEach((p, i) => {
      if (globalSquare(opp, p) === g) {
        s.tokens[opp][i] = YARD;
        captured = true;
        events.push({ type: "captured", color, victim: opp, token: i });
      }
    });
  }

  const reachedHome = to === FINISHED;
  if (reachedHome) events.push({ type: "home", color, token });

  s.dice = null;
  s.legal = [];

  if (s.tokens[color].every((p) => p === FINISHED)) {
    s.phase = "finished";
    s.winner = color;
    events.push({ type: "won", color });
    return { ok: true, state: s, events };
  }

  if (rolled === 6 || captured || reachedHome) {
    events.push({ type: "turn", color, reason: "bonus" });
  } else {
    passTurn(s, events);
  }
  return { ok: true, state: s, events };
}

/** Auto-play choice: the furthest-advanced legal token (lowest index on ties). */
export function pickAutoMove(state: GameState): number | null {
  if (state.dice === null || state.legal.length === 0) return null;
  const tokens = state.tokens[state.turn];
  let best = state.legal[0];
  for (const i of state.legal) if (tokens[i] > tokens[best]) best = i;
  return best;
}

/** Number of squares a pending move travels (for animation locks). */
export function moveDistance(from: Progress, to: Progress): number {
  return from === YARD ? 1 : Math.max(1, to - from);
}
