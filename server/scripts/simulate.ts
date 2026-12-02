// Offline balance simulator: plays many matches with the real engine and weighted dice.
// usage: npx tsx server/scripts/simulate.ts [games=20000] [secondsPerRoll=4]
import {
  DEFAULT_BALANCE,
  move,
  newGame,
  rollDie,
  roll,
  validateBalance,
  type Balance,
  type Color,
  type GameState,
} from "@ludo/shared";

const GAMES = Number(process.argv[2] ?? 20000);
const SEC_PER_ROLL = Number(process.argv[3] ?? 4);

function prng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Policy = "random" | "greedy";

function choose(state: GameState, policy: Policy, rand: () => number): number {
  const legal = state.legal;
  if (policy === "random" || legal.length === 1) return legal[Math.floor(rand() * legal.length)];
  // greedy: capture > finish > release > furthest-advanced
  let best = legal[0];
  let bestScore = -1;
  for (const i of legal) {
    const r = move(state, i);
    if (!r.ok) continue;
    let score = state.tokens[state.turn][i];
    if (r.events.some((e) => e.type === "captured")) score += 1000;
    if (r.events.some((e) => e.type === "home")) score += 500;
    if (state.tokens[state.turn][i] === -1) score += 300;
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

function play(balance: Balance, policy: Policy, rand: () => number) {
  let s = newGame("blue");
  let clock = 0;
  const m = {
    rolls: 0,
    captures: 0,
    threeSixes: 0,
    sixes: { blue: 0, green: 0 } as Record<Color, number>,
    released: { blue: 0, green: 0 } as Record<Color, number>,
  };
  while (s.phase === "playing" && m.rolls < 20000) {
    const v = rollDie(balance, clock, rand);
    const color = s.turn;
    const r = roll(s, v);
    if (!r.ok) throw new Error(r.error);
    m.rolls++;
    clock += SEC_PER_ROLL * 1000;
    if (v === 6) m.sixes[color]++;
    if (r.events.some((e) => e.type === "three_sixes")) m.threeSixes++;
    s = r.state;
    if (s.dice !== null) {
      const tok = choose(s, policy, rand);
      const wasYard = s.tokens[s.turn][tok] === -1;
      const mv = move(s, tok);
      if (!mv.ok) throw new Error(mv.error);
      if (wasYard) m.released[color]++;
      m.captures += mv.events.filter((e) => e.type === "captured").length;
      s = mv.state;
    }
  }
  return { ...m, minutes: (m.rolls * SEC_PER_ROLL) / 60, finished: s.phase === "finished" };
}

const FAIR: Balance = { stages: [{ untilMs: null, weights: [1, 1, 1, 1, 1, 1] }] };
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

function report(label: string, balance: Balance, policy: Policy) {
  const rand = prng(12345);
  const runs = Array.from({ length: GAMES }, () => play(balance, policy, rand));
  const mins = runs.map((r) => r.minutes).sort((a, b) => a - b);
  const within = runs.filter((r) => r.minutes >= 8 && r.minutes <= 10).length / GAMES;
  const under = runs.filter((r) => r.minutes < 8).length / GAMES;
  const over = runs.filter((r) => r.minutes > 10).length / GAMES;
  console.log(
    [
      `${label.padEnd(34)} ${policy.padEnd(6)}`,
      `rolls ${mean(runs.map((r) => r.rolls)).toFixed(0).padStart(4)}`,
      `est.min ${mean(mins).toFixed(1).padStart(5)} (median ${mins[Math.floor(GAMES / 2)].toFixed(1)})`,
      `<8: ${pct(under).padStart(6)}  8-10: ${pct(within).padStart(6)}  >10: ${pct(over).padStart(6)}`,
      `captures ${mean(runs.map((r) => r.captures)).toFixed(1)}`,
      `sixes/pl ${mean(runs.map((r) => (r.sixes.blue + r.sixes.green) / 2)).toFixed(1)}`,
      `released/pl ${mean(runs.map((r) => (r.released.blue + r.released.green) / 2)).toFixed(2)}`,
      `3x6 ${mean(runs.map((r) => r.threeSixes)).toFixed(1)}`,
      `unfinished ${runs.filter((r) => !r.finished).length}`,
    ].join(" | "),
  );
}

// Optional: custom balance JSON as 3rd arg.
const custom = process.argv[4] ? validateBalance(JSON.parse(process.argv[4])) : null;
console.log(`${GAMES} matches per row, assuming ${SEC_PER_ROLL}s per roll (includes the tap and animation)\n`);
for (const policy of ["random", "greedy"] as Policy[]) {
  report("fair dice (no stages)", FAIR, policy);
  report("weighted stages (default)", DEFAULT_BALANCE, policy);
  if (custom) report("custom balance", custom, policy);
}
