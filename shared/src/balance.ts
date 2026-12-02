/** Weighted dice, tuned by *active play time* (server clock). Both players always share
 *  the exact same odds: the roll function takes no player or game-state input. */

export type Weights = [number, number, number, number, number, number];

export interface Stage {
  /** Stage applies while active play time is below this (ms). null = open-ended last stage. */
  untilMs: number | null;
  /** Relative weight of dice faces 1..6. */
  weights: Weights;
}

export interface Balance {
  stages: Stage[];
}

export const DEFAULT_BALANCE: Balance = {
  stages: [
    { untilMs: 2 * 60_000, weights: [12, 12, 12, 12, 12, 40] }, // opening
    { untilMs: 6 * 60_000, weights: [15, 15, 15, 15, 15, 25] }, // middle
    { untilMs: null, weights: [1, 1, 1, 1, 1, 1] }, // standard
  ],
};

export function validateBalance(input: unknown): Balance {
  const b = input as Balance;
  if (!b || !Array.isArray(b.stages) || b.stages.length === 0) throw new Error("balance.stages must be a non-empty array");
  let prev = 0;
  b.stages.forEach((s, i) => {
    const last = i === b.stages.length - 1;
    if (!Array.isArray(s.weights) || s.weights.length !== 6 || s.weights.some((w) => !(w >= 0) || !Number.isFinite(w)))
      throw new Error(`stage ${i}: weights must be 6 non-negative numbers`);
    if (s.weights.reduce((a, c) => a + c, 0) <= 0) throw new Error(`stage ${i}: weights sum to zero`);
    if (last) {
      if (s.untilMs !== null) throw new Error("the last stage must have untilMs: null");
    } else {
      if (typeof s.untilMs !== "number" || !(s.untilMs > prev)) throw new Error(`stage ${i}: untilMs must increase`);
      prev = s.untilMs;
    }
  });
  return b;
}

export function stageIndex(b: Balance, elapsedMs: number): number {
  for (let i = 0; i < b.stages.length; i++) {
    const u = b.stages[i].untilMs;
    if (u === null || elapsedMs < u) return i;
  }
  return b.stages.length - 1;
}

/** Percent chance of rolling a 6 in a stage (for display). */
export function sixPercent(s: Stage): number {
  const total = s.weights.reduce((a, c) => a + c, 0);
  return Math.round((s.weights[5] / total) * 1000) / 10;
}

/** Roll a die. `rand01` must return a uniform number in [0, 1). Each call is independent. */
export function rollDie(b: Balance, elapsedMs: number, rand01: () => number): number {
  const w = b.stages[stageIndex(b, elapsedMs)].weights;
  const total = w.reduce((a, c) => a + c, 0);
  const x = rand01() * total;
  let acc = 0;
  for (let i = 0; i < 6; i++) {
    acc += w[i];
    if (x < acc) return i + 1;
  }
  return 6;
}
