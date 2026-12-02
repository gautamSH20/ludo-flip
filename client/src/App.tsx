import { useState } from "react";
import { GameScreen } from "./Game";
import { Entry, Landing, Waiting } from "./screens";
import { useGame } from "./useGame";

export function App() {
  const game = useGame();
  const [mode, setMode] = useState<"create" | "join" | null>(null);
  const { view } = game;

  let screen;
  if (game.booting) {
    screen = <div className="flex h-full items-center justify-center text-slate-300">Loading…</div>;
  } else if (view && view.status === "waiting") {
    screen = <Waiting view={view} game={game} />;
  } else if (view) {
    screen = <GameScreen view={view} game={game} />;
  } else if (mode) {
    screen = <Entry mode={mode} game={game} onBack={() => setMode(null)} />;
  } else {
    screen = <Landing onPick={setMode} />;
  }

  return (
    <>
      {screen}
      {game.notice && (
        <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex justify-center px-4">
          <div className="rounded-full bg-slate-800/95 px-4 py-2 text-sm shadow-xl ring-1 ring-white/15" role="status">
            {game.notice}
          </div>
        </div>
      )}
    </>
  );
}
