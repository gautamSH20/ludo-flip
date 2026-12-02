import { FINISHED, LAST_RING, START_OFFSET, TRACK_LEN, YARD } from "./engine";
import type { Color, Progress } from "./types";

/** 15x15 grid. Cells are [col,row] with (0,0) top-left. */
export type Cell = [number, number];

function line(x0: number, y0: number, x1: number, y1: number): Cell[] {
  const out: Cell[] = [];
  const dx = Math.sign(x1 - x0);
  const dy = Math.sign(y1 - y0);
  let x = x0;
  let y = y0;
  for (;;) {
    out.push([x, y]);
    if (x === x1 && y === y1) break;
    x += dx;
    y += dy;
  }
  return out;
}

/** The 52-square shared ring, clockwise on screen. Index 0 is Blue's start,
 *  index 26 is Green's start. */
export const RING: Cell[] = [
  ...line(1, 6, 5, 6),
  ...line(6, 5, 6, 0),
  [7, 0],
  [8, 0],
  ...line(8, 1, 8, 5),
  ...line(9, 6, 14, 6),
  [14, 7],
  [14, 8],
  ...line(13, 8, 9, 8),
  ...line(8, 9, 8, 14),
  [7, 14],
  [6, 14],
  ...line(6, 13, 6, 9),
  ...line(5, 8, 0, 8),
  [0, 7],
  [0, 6],
];

/** Private home-column cells (progress 51..55). */
export const HOME_COLUMN: Record<Color, Cell[]> = {
  blue: line(1, 7, 5, 7),
  green: line(13, 7, 9, 7),
};

/** Yard slot centres, in board units (cell centre = col + 0.5). */
export const YARD_SLOTS: Record<Color, { x: number; y: number }[]> = {
  blue: [
    { x: 2, y: 2 },
    { x: 4, y: 2 },
    { x: 2, y: 4 },
    { x: 4, y: 4 },
  ],
  green: [
    { x: 11, y: 11 },
    { x: 13, y: 11 },
    { x: 11, y: 13 },
    { x: 13, y: 13 },
  ],
};

/** Centre of the board position of a token, in board units (0..15). */
export function tokenPosition(color: Color, p: Progress, index: number): { x: number; y: number } {
  if (p === YARD) return YARD_SLOTS[color][index];
  if (p <= LAST_RING) {
    const [c, r] = RING[(START_OFFSET[color] + p) % TRACK_LEN];
    return { x: c + 0.5, y: r + 0.5 };
  }
  if (p < FINISHED) {
    const [c, r] = HOME_COLUMN[color][p - 51];
    return { x: c + 0.5, y: r + 0.5 };
  }
  // Finished tokens sit inside their colour's centre triangle.
  const y = 7.5 + (index - 1.5) * 0.45;
  const bx = 6 + (1.5 - Math.abs(y - 7.5)) / 2;
  return { x: color === "blue" ? bx : 15 - bx, y };
}
