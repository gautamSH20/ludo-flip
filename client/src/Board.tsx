import { useEffect, useRef, useState } from "react";
import {
  HOME_COLUMN,
  MS_PER_SQUARE,
  RING,
  SAFE_SQUARES,
  START_OFFSET,
  YARD,
  YARD_SLOTS,
  tokenPosition,
  type Color,
  type Progress,
} from "@ludo/shared";

export const COLOR_HEX: Record<Color, string> = { blue: "#2563eb", green: "#16a34a" };
const LIGHT: Record<Color, string> = { blue: "#93c5fd", green: "#86efac" };
const MS_STEP = MS_PER_SQUARE;

type Tokens = Record<Color, Progress[]>;

/** Walks displayed tokens one square at a time toward the authoritative state. */
function useAnimatedTokens(target: Tokens): Tokens {
  const [shown, setShown] = useState<Tokens>(target);
  const targetRef = useRef(target);
  targetRef.current = target;

  useEffect(() => {
    const id = setInterval(() => {
      setShown((cur) => {
        const t = targetRef.current;
        let changed = false;
        const next: Tokens = { blue: [...cur.blue], green: [...cur.green] };
        let forwardMoving = false;
        for (const c of ["blue", "green"] as Color[]) {
          t[c].forEach((goal, i) => {
            const now = cur[c][i];
            if (now !== goal && goal > now) {
              forwardMoving = true;
              next[c][i] = now === YARD ? 0 : now + 1;
              changed = true;
            }
          });
        }
        if (!forwardMoving) {
          // captures / resets jump back once forward movement is done
          for (const c of ["blue", "green"] as Color[]) {
            t[c].forEach((goal, i) => {
              if (cur[c][i] > goal) {
                next[c][i] = goal;
                changed = true;
              }
            });
          }
        }
        return changed ? next : cur;
      });
    }, MS_STEP);
    return () => clearInterval(id);
  }, []);

  return shown;
}

interface Props {
  tokens: Tokens;
  /** Colour that may be tapped right now, and which of its tokens are legal. */
  movable: { color: Color; legal: number[] } | null;
  onPick: (token: number) => void;
  dim?: boolean;
  /** Turn the board 180° so the viewer's own colour sits at the bottom, facing them. */
  rotated?: boolean;
}

export function Board({ tokens, movable, onPick, dim, rotated = false }: Props) {
  const shown = useAnimatedTokens(tokens);

  // Group by location so stacked tokens are fanned out slightly.
  const entries: { color: Color; i: number; p: Progress; x: number; y: number; key: string }[] = [];
  for (const color of ["blue", "green"] as Color[])
    shown[color].forEach((p, i) => {
      const pos = tokenPosition(color, p, i);
      entries.push({ color, i, p, x: pos.x, y: pos.y, key: `${pos.x.toFixed(2)},${pos.y.toFixed(2)}` });
    });
  const groups = new Map<string, typeof entries>();
  for (const e of entries) groups.set(e.key, [...(groups.get(e.key) ?? []), e]);

  const homeCells: { c: number; r: number; color: Color }[] = [];
  (["blue", "green"] as Color[]).forEach((color) =>
    HOME_COLUMN[color].forEach(([c, r]) => homeCells.push({ c, r, color })),
  );

  return (
    <svg
      viewBox="0 0 15 15"
      className="block h-full w-full select-none rounded-2xl shadow-2xl transition-[filter] duration-500"
      style={{ filter: dim ? "blur(6px) brightness(.6)" : "none", touchAction: "manipulation" }}
      role="img"
      aria-label="Ludo board"
    >
      <g data-rotated={rotated ? "true" : "false"} transform={rotated ? "rotate(180 7.5 7.5)" : undefined}>
      <rect width="15" height="15" fill="#f8fafc" />

      {/* yards */}
      <rect x="0" y="0" width="6" height="6" fill={COLOR_HEX.blue} />
      <rect x="9" y="9" width="6" height="6" fill={COLOR_HEX.green} />
      <rect x="9" y="0" width="6" height="6" fill="#cbd5e1" />
      <rect x="0" y="9" width="6" height="6" fill="#cbd5e1" />
      <rect x="1" y="1" width="4" height="4" rx="0.6" fill="#f8fafc" />
      <rect x="10" y="10" width="4" height="4" rx="0.6" fill="#f8fafc" />
      <rect x="10" y="1" width="4" height="4" rx="0.6" fill="#e2e8f0" />
      <rect x="1" y="10" width="4" height="4" rx="0.6" fill="#e2e8f0" />
      {(["blue", "green"] as Color[]).flatMap((c) =>
        YARD_SLOTS[c].map((s, i) => (
          <circle key={c + i} cx={s.x} cy={s.y} r="0.55" fill={LIGHT[c]} opacity="0.55" />
        )),
      )}

      {/* ring */}
      {RING.map(([c, r], idx) => {
        const start = (Object.keys(START_OFFSET) as Color[]).find((k) => START_OFFSET[k] === idx);
        return (
          <g key={idx}>
            <rect
              x={c}
              y={r}
              width="1"
              height="1"
              fill={start ? COLOR_HEX[start] : "#ffffff"}
              stroke="#94a3b8"
              strokeWidth="0.04"
            />
            {SAFE_SQUARES.has(idx) && (
              <text
                x={c + 0.5}
                y={r + 0.5}
                fontSize="0.62"
                textAnchor="middle"
                dominantBaseline="central"
                fill={start ? "#fff" : "#94a3b8"}
                transform={rotated ? `rotate(180 ${c + 0.5} ${r + 0.5})` : undefined}
              >
                ★
              </text>
            )}
          </g>
        );
      })}

      {/* home columns */}
      {homeCells.map(({ c, r, color }) => (
        <rect key={`h${c},${r}`} x={c} y={r} width="1" height="1" fill={LIGHT[color]} stroke="#94a3b8" strokeWidth="0.04" />
      ))}

      {/* centre */}
      <polygon points="6,6 7.5,7.5 6,9" fill={COLOR_HEX.blue} />
      <polygon points="9,6 7.5,7.5 9,9" fill={COLOR_HEX.green} />
      <polygon points="6,6 9,6 7.5,7.5" fill="#cbd5e1" />
      <polygon points="6,9 9,9 7.5,7.5" fill="#cbd5e1" />

      {/* tokens */}
      {[...groups.values()].flat().map((e) => {
        const g = groups.get(e.key)!;
        const n = g.length;
        const k = g.indexOf(e);
        const ang = (k / n) * Math.PI * 2;
        const fan = n > 1 && e.p !== YARD ? 0.2 : 0;
        const x = e.x + Math.cos(ang) * fan;
        const y = e.y + Math.sin(ang) * fan;
        const r = e.p === YARD ? 0.42 : n > 1 ? 0.27 : e.p === 56 ? 0.2 : 0.34;
        const canMove = !!movable && movable.color === e.color && movable.legal.includes(e.i);
        return (
          <g
            key={`${e.color}${e.i}`}
            style={{ transform: `translate(${x}px, ${y}px)`, transition: `transform ${MS_STEP - 10}ms linear`, cursor: canMove ? "pointer" : "default" }}
            onClick={canMove ? () => onPick(e.i) : undefined}
          >
            {canMove && (
              <>
                <circle r={r + 0.32} fill="#fde047" opacity="0.35" style={{ animation: "pulse-ring 0.8s infinite" }} />
                <circle r={r + 0.2} fill="none" stroke="#facc15" strokeWidth="0.14" style={{ animation: "pulse-ring 0.8s infinite" }} />
              </>
            )}
            <circle r={r} fill={COLOR_HEX[e.color]} stroke="#fff" strokeWidth="0.1" />
            <circle r={r * 0.4} fill="#ffffff" opacity="0.35" />
            {canMove && <circle r={r + 0.35} fill="transparent" />}
          </g>
        );
      })}
      </g>
    </svg>
  );
}
