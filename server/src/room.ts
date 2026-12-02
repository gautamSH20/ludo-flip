import { randomUUID } from "node:crypto";
import {
  FLIP_OVERLAY_MS,
  MAX_MISSED_TURNS,
  MS_PER_SQUARE,
  NO_MOVE_SHOW_MS,
  ROLL_ANIM_MS,
  TURN_TIMEOUT_MS,
  FLIP_COOLDOWN_MS,
  checkFlip,
  initialOwner,
  move as engineMove,
  moveDistance,
  newGame,
  otherRole,
  pickAutoMove,
  roll as engineRoll,
  rollDie,
  sixPercent,
  swapOwners,
  type GameEvent,
  type GameState,
  type Owner,
  type Role,
  type RoomView,
} from "@ludo/shared";

import { loadBalance, secureRandom } from "./balance";

const BALANCE = loadBalance();

export interface MatchSummary {
  event: "match_end";
  code: string;
  reason: string;
  completed: boolean;
  winnerRole: Role | null;
  /** Active play time (excludes pauses and flip overlays). */
  durationMs: number;
  wallMs: number;
  inTargetWindow: boolean;
  rolls: number;
  sixes: Record<Role, number>;
  tokensReleased: Record<Role, number>;
  captures: Record<Role, number>;
  flips: number;
}

const newStats = () => ({
  rolls: 0,
  sixes: { A: 0, B: 0 } as Record<Role, number>,
  released: { A: 0, B: 0 } as Record<Role, number>,
  captures: { A: 0, B: 0 } as Record<Role, number>,
  flips: 0,
});

interface Slot {
  name: string;
  token: string;
  socketId: string | null;
  connected: boolean;
  left: boolean;
}

type TimerKind = "turn" | "auto_move";

export interface RoomHooks {
  /** Push fresh state to every connected player. */
  onUpdate(room: Room): void;
  /** Named broadcast to both players (flip_started etc). */
  onEvent(name: string, payload?: unknown): void;
  /** Room has no connected players for too long, or was closed. */
  onExpire(room: Room, reason: string): void;
  /** A match ended (win or forfeit). Used for a plain log line, nothing is stored. */
  onMatchEnd?(summary: MatchSummary): void;
}

export const EMPTY_ROOM_TTL_MS = 5 * 60_000;

export type Outcome = { ok: true; retryInMs?: number } | { ok: false; error: string; retryInMs?: number };
const fail = (error: string, retryInMs?: number): Outcome => ({ ok: false, error, retryInMs });
const OK: Outcome = { ok: true };

export class Room {
  status: "waiting" | "playing" | "finished" = "waiting";
  players: { A: Slot; B: Slot | null };
  owner: Owner = initialOwner();
  game: GameState = newGame("blue");
  lastRoll: { seq: number; color: "blue" | "green"; value: number } | null = null;
  paused = false;
  flipping = false;
  lastFlipAt: number | null = null;
  lockUntil = 0;
  missed: Record<Role, number> = { A: 0, B: 0 };
  rematch: Record<Role, boolean> = { A: false, B: false };
  endReason: string | null = null;
  winnerRole: Role | null = null;

  private rollSeq = 0;
  private playAccum = 0;
  private playSince: number | null = null;
  private wallStart = 0;
  private stats = newStats();
  private timer: { kind: TimerKind; at: number; handle: NodeJS.Timeout } | null = null;
  private resumeInfo: { kind: TimerKind; remaining: number } | null = null;
  private flipHandle: NodeJS.Timeout | null = null;
  private expiryHandle: NodeJS.Timeout | null = null;

  constructor(
    public readonly code: string,
    hostName: string,
    private hooks: RoomHooks,
    /** Returns the die value for the given active play time. Injectable for tests. */
    private rng: (playMs: number) => number = (playMs) => rollDie(BALANCE, playMs, secureRandom),
    private now: () => number = () => Date.now(),
  ) {
    this.players = { A: this.newSlot(hostName || "Player A"), B: null };
  }

  private newSlot(name: string): Slot {
    return { name: name.slice(0, 16), token: randomUUID(), socketId: null, connected: false, left: false };
  }

  slot(role: Role): Slot | null {
    return this.players[role];
  }

  roleForToken(token: string): Role | null {
    if (this.players.A.token === token) return "A";
    if (this.players.B && this.players.B.token === token) return "B";
    return null;
  }

  // ---------- play clock (drives the dice stages) ----------

  /** Active play time: runs only while playing, connected and not mid-flip. */
  private updateClock() {
    const running = this.status === "playing" && !this.paused && !this.flipping;
    const t = this.now();
    if (running && this.playSince === null) this.playSince = t;
    else if (!running && this.playSince !== null) {
      this.playAccum += t - this.playSince;
      this.playSince = null;
    }
  }

  playMs(): number {
    return this.playAccum + (this.playSince !== null ? this.now() - this.playSince : 0);
  }

  // ---------- lifecycle ----------

  join(name: string): { role: Role; token: string } | { error: string } {
    if (this.players.B && !this.players.B.left) return { error: "Room is full" };
    if (this.status !== "waiting") return { error: "Game already started" };
    this.players.B = this.newSlot(name || "Player B");
    return { role: "B", token: this.players.B.token };
  }

  connect(role: Role, socketId: string) {
    const s = this.players[role];
    if (!s) return;
    const wasConnected = s.connected;
    s.socketId = socketId;
    s.connected = true;
    this.cancelExpiry();
    if (!wasConnected) this.hooks.onEvent("player_reconnected", { role });
    this.maybeResume();
    this.hooks.onUpdate(this);
  }

  disconnect(role: Role, socketId: string) {
    const s = this.players[role];
    if (!s || s.socketId !== socketId) return; // stale socket
    s.connected = false;
    s.socketId = null;
    if (this.status === "playing") this.pause();
    this.hooks.onEvent("player_disconnected", { role });
    this.hooks.onUpdate(this);
    if (!this.anyConnected()) this.startExpiry();
  }

  private anyConnected() {
    return this.players.A.connected || !!this.players.B?.connected;
  }

  private startExpiry() {
    this.cancelExpiry();
    this.expiryHandle = setTimeout(() => this.close("Room expired"), EMPTY_ROOM_TTL_MS);
  }
  private cancelExpiry() {
    if (this.expiryHandle) clearTimeout(this.expiryHandle);
    this.expiryHandle = null;
  }

  close(reason: string) {
    this.clearTimers();
    this.cancelExpiry();
    this.hooks.onExpire(this, reason);
  }

  dispose() {
    this.clearTimers();
    this.cancelExpiry();
  }

  // ---------- timers ----------

  private clearTimers() {
    if (this.timer) clearTimeout(this.timer.handle);
    this.timer = null;
    this.resumeInfo = null;
    if (this.flipHandle) clearTimeout(this.flipHandle);
    this.flipHandle = null;
  }

  private schedule(kind: TimerKind, delay: number) {
    if (this.timer) clearTimeout(this.timer.handle);
    this.resumeInfo = null;
    const at = this.now() + delay;
    const handle = setTimeout(() => this.fire(kind), delay);
    this.timer = { kind, at, handle };
  }

  private cancelTurnTimer() {
    if (this.timer) clearTimeout(this.timer.handle);
    this.timer = null;
    this.resumeInfo = null;
  }

  /** Arm the auto-play deadline for the current phase (after any animation lock). */
  private armTurn() {
    if (this.status !== "playing") return;
    const lockLeft = Math.max(0, this.lockUntil - this.now());
    const delay = lockLeft + TURN_TIMEOUT_MS;
    if (this.paused || this.flipping) {
      this.cancelTurnTimer();
      this.resumeInfo = { kind: "turn", remaining: delay };
    } else {
      this.schedule("turn", delay);
    }
  }

  private pause() {
    if (this.paused) return;
    this.paused = true;
    this.updateClock();
    if (this.timer) {
      this.resumeInfo = { kind: this.timer.kind, remaining: Math.max(0, this.timer.at - this.now()) };
      clearTimeout(this.timer.handle);
      this.timer = null;
    }
  }

  private maybeResume() {
    if (!this.paused) return;
    const both = this.players.A.connected && !!this.players.B?.connected;
    if (!both || this.status !== "playing") return;
    this.paused = false;
    this.updateClock();
    if (this.resumeInfo && !this.flipping) {
      const { kind, remaining } = this.resumeInfo;
      this.schedule(kind, remaining);
    } else if (!this.flipping && !this.timer) {
      this.armTurn();
    }
  }

  private fire(kind: TimerKind) {
    this.timer = null;
    if (this.status !== "playing" || this.paused || this.flipping) return;
    if (kind === "auto_move") {
      const tok = pickAutoMove(this.game);
      if (tok !== null) this.applyMove(tok, null);
      this.hooks.onUpdate(this);
      return;
    }
    // turn timeout -> counts as a missed turn for whoever holds the current colour
    const role = this.roleOfColour(this.game.turn);
    this.missed[role]++;
    if (this.missed[role] >= MAX_MISSED_TURNS) {
      this.finish(otherRole(role), "Opponent was inactive");
      this.hooks.onUpdate(this);
      return;
    }
    if (this.game.dice === null) {
      this.applyRoll(null);
      if (this.game.dice !== null) {
        // Roll showed a legal move: auto-move after the dice animation.
        this.schedule("auto_move", ROLL_ANIM_MS);
      }
    } else {
      this.applyMove(pickAutoMove(this.game) as number, null);
    }
    this.hooks.onUpdate(this);
  }

  // ---------- actions ----------

  roleOfColour(color: "blue" | "green"): Role {
    return this.owner.A === color ? "A" : "B";
  }

  private locked() {
    return this.now() < this.lockUntil;
  }

  start(role: Role): Outcome {
    if (role !== "A") return fail("Only the host can start the game");
    if (this.status !== "waiting") return fail("Game already started");
    const b = this.players.B;
    if (!b || !b.connected || !this.players.A.connected) return fail("Both players must be connected");
    this.beginMatch();
    this.hooks.onEvent("game_start");
    this.hooks.onUpdate(this);
    return OK;
  }

  private beginMatch() {
    this.status = "playing";
    this.owner = initialOwner();
    this.game = newGame("blue"); // Player A (blue) rolls first
    this.lastRoll = null;
    this.lastFlipAt = null;
    this.lockUntil = 0;
    this.missed = { A: 0, B: 0 };
    this.rematch = { A: false, B: false };
    this.endReason = null;
    this.winnerRole = null;
    this.paused = false;
    this.flipping = false;
    this.playAccum = 0;
    this.playSince = null;
    this.wallStart = this.now();
    this.stats = newStats();
    this.updateClock();
    this.clearTimers();
    this.armTurn();
  }

  private guardAction(role: Role): Outcome | null {
    if (this.status !== "playing") return fail("Game is not active");
    if (this.paused) return fail("Game is paused");
    if (this.flipping) return fail("Board is flipping");
    if (this.locked()) return fail("Please wait");
    if (this.owner[role] !== this.game.turn) return fail("Not your turn");
    return null;
  }

  roll(role: Role): Outcome {
    const g = this.guardAction(role);
    if (g) return g;
    if (this.game.dice !== null) return fail("Pick a token to move");
    this.missed[role] = 0;
    this.applyRoll(role);
    this.hooks.onUpdate(this);
    return OK;
  }

  private applyRoll(_by: Role | null) {
    const value = this.rng(this.playMs());
    const r = engineRoll(this.game, value);
    if (!r.ok) return;
    this.game = r.state;
    this.lastRoll = { seq: ++this.rollSeq, color: r.events[0].type === "rolled" ? r.events[0].color : this.game.turn, value };
    const rolledColor = this.lastRoll.color;
    const rollerRole = this.roleOfColour(rolledColor);
    this.stats.rolls++;
    if (value === 6) this.stats.sixes[rollerRole]++;
    const slow = r.events.some((e: GameEvent) => e.type === "no_move" || e.type === "three_sixes");
    this.lockUntil = this.now() + ROLL_ANIM_MS + (slow ? NO_MOVE_SHOW_MS : 0);
    this.armTurn();
  }

  move(role: Role, token: number): Outcome {
    const g = this.guardAction(role);
    if (g) return g;
    if (this.game.dice === null) return fail("Roll first");
    if (!Number.isInteger(token) || !this.game.legal.includes(token)) return fail("Illegal move");
    this.missed[role] = 0;
    this.applyMove(token, role);
    this.hooks.onUpdate(this);
    return OK;
  }

  private applyMove(token: number, _by: Role | null) {
    const color = this.game.turn;
    const from = this.game.tokens[color][token];
    const r = engineMove(this.game, token);
    if (!r.ok) return;
    this.game = r.state;
    const mover = this.roleOfColour(color);
    if (from === -1) this.stats.released[mover]++;
    for (const e of r.events) if (e.type === "captured") this.stats.captures[mover]++;
    const to = r.state.tokens[color][token];
    this.lockUntil = this.now() + moveDistance(from, to) * MS_PER_SQUARE + 250;
    if (r.state.phase === "finished" && r.state.winner) {
      this.finish(this.roleOfColour(r.state.winner), "All tokens home");
      return;
    }
    this.armTurn();
  }

  private finish(winner: Role, reason: string) {
    this.status = "finished";
    this.updateClock();
    this.winnerRole = winner;
    this.endReason = reason;
    this.clearTimers();
    const durationMs = this.playMs();
    this.hooks.onMatchEnd?.({
      event: "match_end",
      code: this.code,
      reason,
      completed: reason === "All tokens home",
      winnerRole: winner,
      durationMs,
      wallMs: this.now() - this.wallStart,
      inTargetWindow: durationMs >= 8 * 60_000 && durationMs <= 10 * 60_000,
      rolls: this.stats.rolls,
      sixes: { ...this.stats.sixes },
      tokensReleased: { ...this.stats.released },
      captures: { ...this.stats.captures },
      flips: this.stats.flips,
    });
    this.rematch = { A: false, B: false };
    this.hooks.onEvent("game_over", { winnerRole: winner, reason });
  }

  flip(role: Role): Outcome {
    const c = checkFlip({
      role,
      status: this.status,
      paused: this.paused,
      flipping: this.flipping,
      locked: this.locked(),
      movePending: this.game.dice !== null,
      lastFlipAt: this.lastFlipAt,
      now: this.now(),
    });
    if (!c.ok) return fail(c.reason, c.retryInMs);
    this.lastFlipAt = this.now();
    this.flipping = true;
    this.updateClock();
    this.cancelTurnTimer();
    this.hooks.onEvent("flip_started");
    this.hooks.onUpdate(this);
    this.flipHandle = setTimeout(() => this.completeFlip(), FLIP_OVERLAY_MS);
    return OK;
  }

  private completeFlip() {
    this.flipHandle = null;
    if (!this.flipping) return;
    this.owner = swapOwners(this.owner); // positions/progress are untouched
    this.flipping = false;
    this.stats.flips++;
    this.updateClock();
    this.armTurn(); // fresh 15s for the new owner of the current colour
    this.hooks.onEvent("flip_completed");
    this.hooks.onUpdate(this);
  }

  requestRematch(role: Role): Outcome {
    if (this.status !== "finished") return fail("Game is not over");
    if (this.players.A.left || this.players.B?.left) return fail("Opponent left");
    this.rematch[role] = true;
    if (this.rematch.A && this.rematch.B) {
      this.beginMatch();
      this.hooks.onEvent("game_start");
    }
    this.hooks.onUpdate(this);
    return OK;
  }

  /** A player deliberately leaves. */
  exit(role: Role): Outcome {
    const me = this.players[role];
    if (!me) return fail("Not in room");
    me.left = true;
    if (this.status === "waiting") {
      if (role === "A") {
        this.close("Host left the room");
      } else {
        this.players.B = null; // slot frees up
        this.hooks.onUpdate(this);
      }
      return OK;
    }
    if (this.status === "playing") {
      this.finish(otherRole(role), "Opponent left the game");
    }
    this.hooks.onUpdate(this);
    if (this.players.A.left && (this.players.B?.left ?? true)) this.close("Everyone left");
    return OK;
  }

  // ---------- views ----------

  view(role: Role): RoomView {
    const b = this.players.B;
    const playing = this.status === "playing" && !this.flipping;
    return {
      code: this.code,
      you: role,
      status: this.status,
      paused: this.paused,
      flipping: this.flipping,
      players: {
        A: { name: this.players.A.name, connected: this.players.A.connected },
        B: b && !b.left ? { name: b.name, connected: b.connected } : b ? { name: b.name, connected: false } : null,
      },
      owner: this.owner,
      game: this.game,
      lastRoll: this.lastRoll,
      turnPhase: playing ? (this.game.dice === null ? "roll" : "move") : null,
      turnDeadline: this.timer && this.timer.kind === "turn" ? this.timer.at : null,
      lockUntil: this.lockUntil,
      lastFlipAt: this.lastFlipAt,
      flipCooldownMs: FLIP_COOLDOWN_MS,
      missedTurns: this.missed,
      rematch: this.rematch,
      dice: {
        elapsedMs: this.playMs(),
        running: this.playSince !== null,
        stages: BALANCE.stages.map((st) => ({ untilMs: st.untilMs, sixPct: sixPercent(st) })),
      },
      endReason: this.endReason,
      winnerRole: this.winnerRole,
      serverNow: this.now(),
    };
  }
}
