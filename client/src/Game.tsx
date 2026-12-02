import { useEffect, useRef, useState, type ReactNode } from "react";
import { FINISHED, ROLL_ANIM_MS, TURN_TIMEOUT_MS, MAX_MISSED_TURNS, otherRole, type Color, type Role, type RoomView } from "@ludo/shared";
import { Board, COLOR_HEX } from "./Board";
import { serverNow, useTick, type Game } from "./useGame";

const cap = (c: Color) => c[0].toUpperCase() + c.slice(1);

const PIPS: Record<number, [number, number][]> = {
  1: [[1, 1]],
  2: [[0, 0], [2, 2]],
  3: [[0, 0], [1, 1], [2, 2]],
  4: [[0, 0], [2, 0], [0, 2], [2, 2]],
  5: [[0, 0], [2, 0], [1, 1], [0, 2], [2, 2]],
  6: [[0, 0], [2, 0], [0, 1], [2, 1], [0, 2], [2, 2]],
};

function DiceFace({ value, rolling, color }: { value: number | null; rolling: boolean; color: Color }) {
  return (
    <svg viewBox="0 0 3 3" className={`h-14 w-14 shrink-0 rounded-xl bg-white shadow ${rolling ? "animate-bounce" : ""}`} aria-label={value ? `Dice ${value}` : "Dice"}>
      {value ? (
        PIPS[value].map(([x, y], i) => <circle key={i} cx={x + 0.5} cy={y + 0.5} r="0.26" fill={COLOR_HEX[color]} />)
      ) : (
        <text x="1.5" y="1.5" textAnchor="middle" dominantBaseline="central" fontSize="1.4" fill="#94a3b8">?</text>
      )}
    </svg>
  );
}

/** Shows the latest roll for a colour; spins briefly when a new roll arrives. */
function useDice(view: RoomView, color: Color) {
  const seq = view.lastRoll?.seq ?? 0;
  const mine = view.lastRoll && view.lastRoll.color === color ? view.lastRoll.value : null;
  const prev = useRef(seq);
  const [rolling, setRolling] = useState(false);
  const [face, setFace] = useState<number | null>(mine);
  useEffect(() => {
    if (seq === prev.current) return;
    prev.current = seq;
    if (view.lastRoll?.color !== color) return;
    setRolling(true);
    const id = setInterval(() => setFace(1 + Math.floor(Math.random() * 6)), 70);
    const stop = setTimeout(() => {
      clearInterval(id);
      setRolling(false);
      setFace(view.lastRoll!.value);
    }, ROLL_ANIM_MS - 50);
    return () => {
      clearInterval(id);
      clearTimeout(stop);
    };
  }, [seq, color, view.lastRoll]);
  useEffect(() => {
    if (!rolling) setFace(mine);
  }, [mine, rolling]);
  return { face, rolling };
}

function PlayerCard({ view, role, game, children }: { view: RoomView; role: Role; game: Game; children?: ReactNode }) {
  const p = view.players[role];
  const color = view.owner[role];
  const isTurn = view.status === "playing" && view.game.turn === color;
  const finished = view.game.tokens[color].filter((t) => t === FINISHED).length;
  const { face, rolling } = useDice(view, color);
  const me = view.you === role;
  const left = view.turnDeadline ? Math.max(0, Math.min(TURN_TIMEOUT_MS, view.turnDeadline - serverNow())) : null;
  const missed = view.missedTurns[role];
  void game;
  return (
    <div
      className={`rounded-2xl border p-3 backdrop-blur transition ${isTurn ? "border-yellow-300/70 bg-white/10 shadow-[0_0_0_2px_rgba(253,224,71,.25)]" : "border-white/10 bg-white/5"}`}
    >
      <div className="flex items-center gap-3">
        <DiceFace value={face} rolling={rolling} color={color} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${p?.connected ? "bg-emerald-400" : "bg-red-400"}`} title={p?.connected ? "Connected" : "Disconnected"} />
            <span className="truncate font-semibold">{p?.name ?? "—"}</span>
            {me && <span className="rounded bg-white/15 px-1.5 text-xs">you</span>}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-slate-300">
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: COLOR_HEX[color] }} />
              Controls {cap(color)}
            </span>
            <span>Home {finished}/4</span>
            {missed > 0 && <span className="text-amber-300">Missed {missed}/{MAX_MISSED_TURNS}</span>}
          </div>
        </div>
        {isTurn && (
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wider text-yellow-200">{me ? "Your turn" : "Their turn"}</div>
            <div className="font-mono text-xl tabular-nums">{left !== null ? Math.ceil(left / 1000) : "·"}</div>
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

const PHASE_LABELS = ["Fast start", "Fast play", "Normal dice"];

/** Same label and odds for both players, so the faster early game is never hidden. */
function DicePhase({ view }: { view: RoomView }) {
  const { stages, elapsedMs, running } = view.dice;
  const elapsed = running ? elapsedMs + (serverNow() - view.serverNow) : elapsedMs;
  let i = stages.findIndex((s) => s.untilMs === null || elapsed < s.untilMs);
  if (i < 0) i = stages.length - 1;
  if (view.status === "waiting") return null;
  const six = stages[i].sixPct;
  const tip = i === stages.length - 1 ? "Every number has an equal chance." : `Chance of rolling a 6: ${six}%. The same for both players.`;
  return (
    <span title={tip} className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${i === stages.length - 1 ? "bg-white/10 text-slate-200" : "bg-amber-400/20 text-amber-200"}`}>
      {PHASE_LABELS[Math.min(i, PHASE_LABELS.length - 1)]} · 6 = {six}%
    </span>
  );
}

function Spinner() {
  return <div className="h-16 w-16 rounded-full border-4 border-white/20 border-t-white" style={{ animation: "spin 0.9s linear infinite" }} />;
}

export function GameScreen({ game, view }: { game: Game; view: RoomView }) {
  useTick(100);
  const me = view.you;
  const opp = otherRole(me);
  const myColor = view.owner[me];
  // Keep the flip overlay up briefly after the server finishes, so the board turns
  // (ownership swap -> rotated view) while it is still hidden behind the blur.
  const [overlay, setOverlay] = useState(view.flipping);
  useEffect(() => {
    if (view.flipping) return setOverlay(true);
    const id = setTimeout(() => setOverlay(false), 500);
    return () => clearTimeout(id);
  }, [view.flipping]);
  const rotated = myColor === "blue"; // Green sits bottom-right by default; Blue's view is turned 180°
  const now = serverNow();
  const locked = now < view.lockUntil;
  const busy = locked || view.flipping || overlay || view.paused;
  const playing = view.status === "playing";
  const isMyTurn = playing && view.game.turn === myColor;
  const canRoll = isMyTurn && view.turnPhase === "roll" && !busy;
  const movable = isMyTurn && view.turnPhase === "move" && !busy ? { color: myColor, legal: view.game.legal } : null;

  const cooldownLeft = view.lastFlipAt ? Math.max(0, view.lastFlipAt + view.flipCooldownMs - now) : 0;
  const canFlip = me === "B" && playing && !busy && view.game.dice === null && cooldownLeft === 0;

  const [confirmExit, setConfirmExit] = useState(false);
  const prevColor = useRef(myColor);
  useEffect(() => {
    if (prevColor.current !== myColor) {
      game.flash(`Sides flipped! You now control ${cap(myColor)}`);
      prevColor.current = myColor;
    }
  }, [myColor, game]);

  const act = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    if (!r.ok && "error" in r && r.error) game.flash(r.error);
  };

  const oppP = view.players[opp];
  const banner = !game.online
    ? "Reconnecting to the server…"
    : view.paused
      ? `${oppP?.name ?? "Opponent"} disconnected. Game paused, waiting for them to reconnect…`
      : null;

  const winner = view.winnerRole;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-[1200px] flex-col gap-3 p-3 sm:p-4">
      <header className="flex items-center justify-between gap-2 text-sm">
        <div className="flex items-center gap-2">
          <span className="text-lg font-extrabold tracking-tight">
            Ludo <span className="text-emerald-400">Flip</span>
          </span>
          <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-xs">{view.code}</span>
          <DicePhase view={view} />
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden items-center gap-1.5 text-xs text-slate-300 sm:flex">
            <span className={`h-2 w-2 rounded-full ${game.online ? "bg-emerald-400" : "bg-red-400"}`} />
            {game.online ? "Connected" : "Offline"}
          </span>
          <button className="rounded-lg border border-white/20 px-3 py-1.5 text-xs font-medium hover:bg-white/10" onClick={() => setConfirmExit(true)}>
            Exit game
          </button>
        </div>
      </header>

      {banner && <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-center text-sm text-amber-200">{banner}</div>}

      <div className="grid flex-1 grid-cols-1 items-start gap-3 lg:grid-cols-[280px_minmax(0,1fr)_280px] lg:items-center">
        <div className="order-1 lg:order-none">
          <PlayerCard view={view} role={opp} game={game} />
        </div>

        <div className="order-2 mx-auto w-[min(100%,54vh)] lg:order-none lg:w-[min(100%,80vh)]">
          <div className="aspect-square w-full">
            <Board tokens={view.game.tokens} movable={movable} onPick={(t) => act(game.move(t))} dim={overlay} rotated={rotated} />
          </div>
        </div>

        <div className="order-3 flex flex-col gap-3 lg:order-none">
          <PlayerCard view={view} role={me} game={game}>
            <div className="mt-3 flex gap-2">
              <button
                disabled={!canRoll}
                onClick={() => act(game.roll())}
                className={`flex-1 rounded-xl px-4 py-3 text-base font-bold transition ${canRoll ? "bg-yellow-400 text-slate-900 shadow-lg hover:bg-yellow-300 active:scale-95" : "bg-white/10 text-slate-400"}`}
              >
                {view.turnPhase === "move" && isMyTurn ? "Pick a token" : isMyTurn ? "Roll dice" : "Waiting…"}
              </button>
              {me === "B" && (
                <button
                  disabled={!canFlip}
                  onClick={() => act(game.flip())}
                  className={`rounded-xl px-4 py-3 text-base font-bold transition ${canFlip ? "bg-gradient-to-r from-blue-500 to-emerald-500 text-white shadow-lg hover:brightness-110 active:scale-95" : "bg-white/10 text-slate-400"}`}
                  title="Swap which colour each player controls"
                >
                  {cooldownLeft > 0 ? `Flip · ${Math.ceil(cooldownLeft / 1000)}s` : "Flip"}
                </button>
              )}
            </div>
          </PlayerCard>
          <p className="px-1 text-center text-xs text-slate-400">
            {me === "B" ? "Flip swaps control of the blue and green tokens. 10s cooldown." : "Player B may flip sides at any time."}
          </p>
        </div>
      </div>

      {overlay && (
        <div
          className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-4 bg-slate-950/70 backdrop-blur-sm"
          style={{ opacity: view.flipping ? 1 : 0, transition: "opacity 500ms ease-out" }}
          role="status"
          aria-live="polite"
        >
          <Spinner />
          <div className="text-2xl font-bold">Flipping sides…</div>
          <div className="text-sm text-slate-300">Synchronizing token ownership</div>
        </div>
      )}

      {view.status === "finished" && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-slate-900 p-6 text-center shadow-2xl" style={{ animation: "pop .25s ease-out" }}>
            <div className="text-5xl">{winner === me ? "🏆" : "🎲"}</div>
            <h2 className="mt-2 text-2xl font-extrabold">{winner === me ? "You won!" : `${view.players[winner ?? me]?.name ?? "Opponent"} won`}</h2>
            <p className="mt-1 text-sm text-slate-300">{view.endReason}</p>
            <div className="mt-5 flex flex-col gap-2">
              {oppP && !view.endReason?.includes("left") && (
                <button
                  disabled={view.rematch[me]}
                  onClick={() => act(game.rematch())}
                  className="rounded-xl bg-emerald-500 px-4 py-3 font-bold text-slate-900 hover:bg-emerald-400 disabled:bg-white/10 disabled:text-slate-300"
                >
                  {view.rematch[me] ? "Waiting for opponent…" : view.rematch[opp] ? "Accept rematch" : "Play again"}
                </button>
              )}
              <button onClick={() => game.exit()} className="rounded-xl border border-white/20 px-4 py-3 font-medium hover:bg-white/10">
                Leave room
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmExit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-slate-900 p-6 text-center">
            <h3 className="text-lg font-bold">Leave the game?</h3>
            <p className="mt-1 text-sm text-slate-300">{playing ? "Leaving counts as a forfeit and your opponent wins." : "You will leave the room."}</p>
            <div className="mt-5 flex gap-2">
              <button className="flex-1 rounded-xl border border-white/20 px-4 py-2.5 hover:bg-white/10" onClick={() => setConfirmExit(false)}>
                Stay
              </button>
              <button className="flex-1 rounded-xl bg-red-500 px-4 py-2.5 font-bold hover:bg-red-400" onClick={() => game.exit()}>
                Leave
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
