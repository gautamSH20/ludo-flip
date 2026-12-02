import { useState, type ReactNode } from "react";
import type { RoomView } from "@ludo/shared";
import { loadName, saveName } from "./socket";
import type { Game } from "./useGame";

export function Shell({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex min-h-full w-full max-w-md flex-col justify-center gap-6 p-5">{children}</div>;
}

export function Logo() {
  return (
    <div className="text-center">
      <div className="flex justify-center gap-2 text-4xl">
        <span className="inline-block h-9 w-9 rounded-full border-4 border-white bg-blue-600" />
        <span className="inline-block h-9 w-9 rounded-full border-4 border-white bg-emerald-600" />
      </div>
      <h1 className="mt-3 text-4xl font-black tracking-tight">
        Ludo <span className="bg-gradient-to-r from-blue-400 to-emerald-400 bg-clip-text text-transparent">Flip</span>
      </h1>
      <p className="mt-1 text-sm text-slate-300">Two players. One twist. Swap sides mid-game.</p>
    </div>
  );
}

const btn = "w-full rounded-xl px-4 py-3.5 text-base font-bold transition active:scale-[.98] disabled:opacity-50";

export function Landing({ onPick }: { onPick: (m: "create" | "join") => void }) {
  return (
    <Shell>
      <Logo />
      <div className="rounded-2xl border border-white/10 bg-white/5 p-5 backdrop-blur">
        <h2 className="mb-4 text-center text-xl font-bold">Play Online</h2>
        <div className="flex flex-col gap-3">
          <button className={`${btn} bg-blue-600 hover:bg-blue-500`} onClick={() => onPick("create")}>
            Create Game
          </button>
          <button className={`${btn} bg-emerald-600 hover:bg-emerald-500`} onClick={() => onPick("join")}>
            Join Game
          </button>
        </div>
      </div>
      <ul className="space-y-1 text-center text-xs text-slate-400">
        <li>Roll a 6 to bring a token out · capture opponents · reach home.</li>
        <li>The player who joins gets a <b className="text-slate-200">Flip</b> button that swaps who controls each colour.</li>
      </ul>
    </Shell>
  );
}

export function Entry({ mode, game, onBack }: { mode: "create" | "join"; game: Game; onBack: () => void }) {
  const [name, setName] = useState(loadName());
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    saveName(name.trim());
    const e = mode === "create" ? await game.create(name.trim()) : await game.join(code.trim(), name.trim());
    if (e) setErr(e);
    setBusy(false);
  };

  return (
    <Shell>
      <Logo />
      <form
        className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/5 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h2 className="text-center text-xl font-bold">{mode === "create" ? "Create Game" : "Join Game"}</h2>
        <p className="text-center text-xs text-slate-400">
          {mode === "create" ? "You'll be Player A (Blue) and get a code to share." : "You'll be Player B (Green) and can use Flip."}
        </p>
        <label className="text-xs text-slate-300">
          Your name (optional)
          <input
            value={name}
            maxLength={16}
            onChange={(e) => setName(e.target.value)}
            placeholder={mode === "create" ? "Player A" : "Player B"}
            className="mt-1 w-full rounded-lg border border-white/15 bg-slate-900/70 px-3 py-2.5 text-base text-white outline-none focus:border-blue-400"
          />
        </label>
        {mode === "join" && (
          <label className="text-xs text-slate-300">
            Room code
            <input
              value={code}
              autoFocus
              maxLength={6}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="AB12CD"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              className="mt-1 w-full rounded-lg border border-white/15 bg-slate-900/70 px-3 py-3 text-center font-mono text-2xl tracking-[.3em] text-white outline-none focus:border-emerald-400"
            />
          </label>
        )}
        {err && <div className="rounded-lg bg-red-500/15 px-3 py-2 text-center text-sm text-red-300">{err}</div>}
        <button disabled={busy || (mode === "join" && code.trim().length < 6) || !game.online} className={`${btn} ${mode === "create" ? "bg-blue-600 hover:bg-blue-500" : "bg-emerald-600 hover:bg-emerald-500"}`}>
          {busy ? "…" : mode === "create" ? "Create room" : "Join room"}
        </button>
        {!game.online && <div className="text-center text-xs text-amber-300">Can't reach the game server…</div>}
        <button type="button" onClick={onBack} className="text-sm text-slate-400 hover:text-white">
          ← Back
        </button>
      </form>
    </Shell>
  );
}

export function Waiting({ view, game }: { view: RoomView; game: Game }) {
  const [copied, setCopied] = useState(false);
  const isHost = view.you === "A";
  const b = view.players.B;
  const ready = !!b && b.connected && view.players.A.connected;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(view.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      game.flash("Couldn't copy. Select the code manually.");
    }
  };

  return (
    <Shell>
      <Logo />
      <div className="flex flex-col gap-4 rounded-2xl border border-white/10 bg-white/5 p-5 text-center">
        <div>
          <div className="text-xs uppercase tracking-widest text-slate-400">Room code</div>
          <div className="mt-1 font-mono text-5xl font-black tracking-[.2em]">{view.code}</div>
          {isHost && (
            <button onClick={copy} className="mt-2 rounded-lg border border-white/20 px-3 py-1.5 text-sm hover:bg-white/10">
              {copied ? "Copied ✓" : "Copy code"}
            </button>
          )}
        </div>
        <div className="space-y-2 text-left text-sm">
          <Row name={view.players.A.name} tag="Player A · Blue" on={view.players.A.connected} you={view.you === "A"} />
          {b ? <Row name={b.name} tag="Player B · Green" on={b.connected} you={view.you === "B"} /> : <Row name="Waiting for opponent…" tag="Player B · Green" on={false} pending />}
        </div>
        {isHost ? (
          <button disabled={!ready} onClick={async () => { const r = await game.start(); if (!r.ok && "error" in r) game.flash(r.error); }} className={`${btn} bg-yellow-400 text-slate-900 hover:bg-yellow-300`}>
            {ready ? "Start match" : b ? "Opponent offline…" : "Waiting for opponent…"}
          </button>
        ) : (
          <div className="rounded-lg bg-emerald-500/15 px-3 py-2 text-sm text-emerald-200">Joined successfully! Waiting for the host to start…</div>
        )}
        <button onClick={() => game.exit()} className="text-sm text-slate-400 hover:text-white">
          Leave room
        </button>
      </div>
    </Shell>
  );
}

function Row({ name, tag, on, you, pending }: { name: string; tag: string; on: boolean; you?: boolean; pending?: boolean }) {
  return (
    <div className={`flex items-center gap-3 rounded-lg bg-slate-900/60 px-3 py-2 ${pending ? "opacity-60" : ""}`}>
      <span className={`h-2.5 w-2.5 rounded-full ${on ? "bg-emerald-400" : pending ? "animate-pulse bg-amber-400" : "bg-red-400"}`} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">
          {name} {you && <span className="text-xs text-slate-400">(you)</span>}
        </div>
        <div className="text-xs text-slate-400">{tag}</div>
      </div>
      <span className="text-xs text-slate-300">{pending ? "" : on ? "Connected" : "Disconnected"}</span>
    </div>
  );
}
