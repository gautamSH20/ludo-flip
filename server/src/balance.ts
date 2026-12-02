import { randomInt } from "node:crypto";
import { DEFAULT_BALANCE, validateBalance, type Balance } from "@ludo/shared";

/** Dice odds. Override at startup with LUDO_BALANCE='{"stages":[...]}' (same shape as DEFAULT_BALANCE). */
export function loadBalance(env: NodeJS.ProcessEnv = process.env): Balance {
  const raw = env.LUDO_BALANCE;
  if (!raw) return DEFAULT_BALANCE;
  try {
    return validateBalance(JSON.parse(raw));
  } catch (e) {
    console.warn(`Ignoring invalid LUDO_BALANCE (${(e as Error).message}); using defaults.`);
    return DEFAULT_BALANCE;
  }
}

/** Cryptographically secure uniform number in [0, 1). */
export const secureRandom = (): number => randomInt(0, 2 ** 32) / 2 ** 32;
