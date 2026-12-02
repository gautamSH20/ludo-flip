import type { Color, Role } from "./types";

export const FLIP_COOLDOWN_MS = 10_000;
export const FLIP_OVERLAY_MS = 1_500;
export const TURN_TIMEOUT_MS = 15_000;
export const MAX_MISSED_TURNS = 3;
export const MS_PER_SQUARE = 90;
export const ROLL_ANIM_MS = 450;
export const NO_MOVE_SHOW_MS = 600;

export type Owner = Record<Role, Color>;

export const initialOwner = (): Owner => ({ A: "blue", B: "green" });

/** Flip swaps who controls which colour. Token positions are never touched. */
export function swapOwners(o: Owner): Owner {
  return { A: o.B, B: o.A };
}

export interface FlipContext {
  role: Role;
  status: "waiting" | "playing" | "finished";
  paused: boolean;
  flipping: boolean;
  /** Server animation/roll lock is active. */
  locked: boolean;
  /** A roll has been made and is awaiting a token choice. */
  movePending: boolean;
  lastFlipAt: number | null;
  now: number;
}

export type FlipCheck =
  | { ok: true }
  | { ok: false; reason: string; retryInMs?: number };

export function checkFlip(c: FlipContext): FlipCheck {
  if (c.role !== "B") return { ok: false, reason: "Only Player B can flip" };
  if (c.status !== "playing") return { ok: false, reason: "Game is not active" };
  if (c.paused) return { ok: false, reason: "Game is paused" };
  if (c.flipping) return { ok: false, reason: "Flip already in progress" };
  if (c.locked) return { ok: false, reason: "Wait for the current action to finish" };
  if (c.movePending) return { ok: false, reason: "Finish the current move first" };
  if (c.lastFlipAt !== null) {
    const left = c.lastFlipAt + FLIP_COOLDOWN_MS - c.now;
    if (left > 0) return { ok: false, reason: "Flip is on cooldown", retryInMs: left };
  }
  return { ok: true };
}
