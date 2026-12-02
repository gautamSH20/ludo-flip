import type { Color, GameState, Role } from "./types";
import type { Owner } from "./flip";

export interface PublicPlayer {
  name: string;
  connected: boolean;
}

export interface RoomView {
  code: string;
  you: Role;
  status: "waiting" | "playing" | "finished";
  paused: boolean;
  flipping: boolean;
  players: { A: PublicPlayer; B: PublicPlayer | null };
  owner: Owner;
  game: GameState;
  /** Last dice roll (seq increments each roll) so clients can animate it. */
  lastRoll: { seq: number; color: Color; value: number } | null;
  turnPhase: "roll" | "move" | null;
  /** Epoch ms when the current turn phase auto-plays, or null (paused/locked/idle). */
  turnDeadline: number | null;
  /** Server animation lock end (epoch ms). */
  lockUntil: number;
  lastFlipAt: number | null;
  flipCooldownMs: number;
  missedTurns: Record<Role, number>;
  rematch: Record<Role, boolean>;
  /** Public dice-odds info (identical for both players) so the UI can show the current phase. */
  dice: {
    /** Active play time at `serverNow`. */
    elapsedMs: number;
    /** Whether the play clock is currently running (false while paused / flipping / finished). */
    running: boolean;
    stages: { untilMs: number | null; sixPct: number }[];
  };
  endReason: string | null;
  winnerRole: Role | null;
  serverNow: number;
}

export interface Session {
  code: string;
  token: string;
  role: Role;
}

export type Ack<T = {}> = ({ ok: true } & T) | { ok: false; error: string };

export interface ClientToServer {
  create_room: (p: { name?: string }, cb: (r: Ack<{ session: Session }>) => void) => void;
  join_room: (p: { code: string; name?: string }, cb: (r: Ack<{ session: Session }>) => void) => void;
  resume_session: (p: { code: string; token: string }, cb: (r: Ack<{ session: Session }>) => void) => void;
  start_game: (cb: (r: Ack) => void) => void;
  roll_dice: (cb: (r: Ack) => void) => void;
  move_token: (p: { token: number }, cb: (r: Ack) => void) => void;
  flip_request: (cb: (r: Ack<{ retryInMs?: number }>) => void) => void;
  rematch_request: (cb: (r: Ack) => void) => void;
  exit_game: (cb: (r: Ack) => void) => void;
}

export interface ServerToClient {
  room_state: (v: RoomView) => void;
  player_joined: (p: { name: string }) => void;
  game_start: () => void;
  flip_started: () => void;
  flip_completed: () => void;
  player_disconnected: (p: { role: Role }) => void;
  player_reconnected: (p: { role: Role }) => void;
  game_over: (p: { winnerRole: Role | null; reason: string }) => void;
  room_closed: (p: { reason: string }) => void;
  notice: (p: { message: string }) => void;
}
