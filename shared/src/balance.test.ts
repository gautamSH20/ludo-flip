import { describe, expect, it } from "vitest";
import { DEFAULT_BALANCE, rollDie, sixPercent, stageIndex, validateBalance } from "./index";

// Small deterministic PRNG (mulberry32) so the statistical tests never flake.
function prng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const freq = (ms: number, n = 200_000, seed = 7) => {
  const r = prng(seed);
  const c = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) c[rollDie(DEFAULT_BALANCE, ms, r) - 1]++;
  return c.map((x) => x / n);
};

describe("weighted dice stages", () => {
  it("picks the stage from active play time", () => {
    expect(stageIndex(DEFAULT_BALANCE, 0)).toBe(0);
    expect(stageIndex(DEFAULT_BALANCE, 119_999)).toBe(0);
    expect(stageIndex(DEFAULT_BALANCE, 120_000)).toBe(1);
    expect(stageIndex(DEFAULT_BALANCE, 359_999)).toBe(1);
    expect(stageIndex(DEFAULT_BALANCE, 360_000)).toBe(2);
    expect(stageIndex(DEFAULT_BALANCE, 99 * 60_000)).toBe(2);
  });
  it("opening: 40% sixes, 12% each other face", () => {
    const f = freq(30_000);
    expect(f[5]).toBeCloseTo(0.4, 2);
    for (let i = 0; i < 5; i++) expect(f[i]).toBeCloseTo(0.12, 2);
  });
  it("middle: 25% sixes, 15% each other face", () => {
    const f = freq(3 * 60_000);
    expect(f[5]).toBeCloseTo(0.25, 2);
    for (let i = 0; i < 5; i++) expect(f[i]).toBeCloseTo(0.15, 2);
  });
  it("final: standard fair die", () => {
    const f = freq(7 * 60_000);
    for (const x of f) expect(x).toBeCloseTo(1 / 6, 2);
  });
  it("rolls are independent of the previous roll", () => {
    const r = prng(99);
    let afterSix = 0, sixes = 0, afterOther = 0, others = 0, prev = 0;
    for (let i = 0; i < 400_000; i++) {
      const v = rollDie(DEFAULT_BALANCE, 0, r);
      if (prev === 6) { sixes++; if (v === 6) afterSix++; } else if (prev) { others++; if (v === 6) afterOther++; }
      prev = v;
    }
    expect(afterSix / sixes).toBeCloseTo(0.4, 1);
    expect(afterOther / others).toBeCloseTo(0.4, 1);
  });
  it("has no player input at all: the die depends only on time and randomness", () => {
    expect(rollDie.length).toBe(3);
  });
  it("reports six percentages for the UI", () => {
    expect(DEFAULT_BALANCE.stages.map(sixPercent)).toEqual([40, 25, 16.7]);
  });
  it("validates a custom balance config", () => {
    expect(() => validateBalance({ stages: [{ untilMs: null, weights: [1, 1, 1, 1, 1, 1] }] })).not.toThrow();
    expect(() => validateBalance({ stages: [] })).toThrow();
    expect(() => validateBalance({ stages: [{ untilMs: null, weights: [0, 0, 0, 0, 0, 0] }] })).toThrow();
    expect(() => validateBalance({ stages: [{ untilMs: 100, weights: [1, 1, 1, 1, 1, 1] }] })).toThrow(); // last must be open-ended
    expect(() => validateBalance({ stages: [{ untilMs: 100, weights: [1, 1, 1, 1, 1, 1] }, { untilMs: 50, weights: [1, 1, 1, 1, 1, 1] }, { untilMs: null, weights: [1, 1, 1, 1, 1, 1] }] })).toThrow();
  });
});
