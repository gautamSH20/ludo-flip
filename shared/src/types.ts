export type Color = "blue" | "green";
export type Role = "A" | "B";

export const COLORS: Color[] = ["blue", "green"];
export const otherColor = (c: Color): Color => (c === "blue" ? "green" : "blue");
export const otherRole = (r: Role): Role => (r === "A" ? "B" : "A");

/** Progress model per token:
 *  -1      = in the yard (home base)
 *  0..50   = on the shared ring, relative to the colour's start square (0 = start)
 *  51..55  = in the colour's private home column
 *  56      = finished (centre)
 */
export type Progress = number;

export interface GameState {
  phase: "playing" | "finished";
  tokens: Record<Color, Progress[]>;
  /** Colour whose turn it is. Turn belongs to the colour, not the human. */
  turn: Color;
  /** Rolled value awaiting a token choice, or null when the turn is in the "roll" phase. */
  dice: number | null;
  /** Token indices that may legally move with `dice`. */
  legal: number[];
  /** Consecutive sixes rolled in the current turn chain. */
  sixStreak: number;
  winner: Color | null;
}

export type GameEvent =
  | { type: "rolled"; color: Color; value: number }
  | { type: "three_sixes"; color: Color }
  | { type: "no_move"; color: Color }
  | { type: "moved"; color: Color; token: number; from: Progress; to: Progress }
  | { type: "captured"; color: Color; victim: Color; token: number }
  | { type: "home"; color: Color; token: number }
  | { type: "won"; color: Color }
  | { type: "turn"; color: Color; reason: "bonus" | "pass" };

export type Result =
  | { ok: true; state: GameState; events: GameEvent[] }
  | { ok: false; error: string };
