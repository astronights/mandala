/**
 * Symmetric drawing over the day's mandala.
 *
 * A stroke is drawn once and shown in every symmetric copy: k rotations by
 * 360°/k, each also mirrored. The mirror lines are the mandala's own (the
 * vertical axis and its rotations), so drawings line up with the pattern.
 * Points are in the SVG's view coordinates ([-500, 500]², centre at 0).
 */

export interface Stroke {
  /** Palette index. */
  c: number;
  /** Lines of symmetry when drawn (0 = just this stroke). */
  k: number;
  /** Flattened [x0, y0, x1, y1, ...], in half-units (integers) to stay compact. */
  p: number[];
}

/** Stored precision: half a unit, ~0.2px on a phone at 1×, still smooth at 6×. */
const PRECISION = 2;
export const BRUSH_WIDTH = 5;
/** Stop runaway strokes from growing storage without bound. */
export const MAX_POINTS = 600;

export type Point = [number, number];

export function encodePoints(points: Point[]): number[] {
  return points.flatMap(([x, y]) => [Math.round(x * PRECISION), Math.round(y * PRECISION)]);
}

export function decodePoints(p: number[]): Point[] {
  const out: Point[] = [];
  for (let i = 0; i + 1 < p.length; i += 2) out.push([p[i] / PRECISION, p[i + 1] / PRECISION]);
  return out;
}

/** Ramer–Douglas–Peucker: drop points that don't change the line's shape. */
export function simplify(points: Point[], tolerance = 0.8): Point[] {
  if (points.length <= 2) return points;
  const [ax, ay] = points[0];
  const [bx, by] = points[points.length - 1];
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  let maxDist = -1;
  let index = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const [px, py] = points[i];
    const dist =
      len === 0
        ? Math.hypot(px - ax, py - ay)
        : Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }
  if (maxDist <= tolerance) return [points[0], points[points.length - 1]];
  return [
    ...simplify(points.slice(0, index + 1), tolerance).slice(0, -1),
    ...simplify(points.slice(index), tolerance),
  ];
}

const f = (n: number) => Math.round(n * 100) / 100;

/** A smooth path through the points (quadratic curves through midpoints). */
export function strokePath(points: Point[]): string {
  if (points.length === 0) return "";
  const [x0, y0] = points[0];
  // A tap leaves a dot: a zero-length line with round caps.
  if (points.length === 1) return `M ${f(x0)} ${f(y0)} l 0.01 0`;
  if (points.length === 2) return `M ${f(x0)} ${f(y0)} L ${f(points[1][0])} ${f(points[1][1])}`;
  let d = `M ${f(x0)} ${f(y0)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += ` Q ${f(x)} ${f(y)} ${f((x + nx) / 2)} ${f((y + ny) / 2)}`;
  }
  const [lx, ly] = points[points.length - 1];
  return `${d} L ${f(lx)} ${f(ly)}`;
}

/** SVG transforms for every symmetric copy of a stroke drawn with k lines. */
export function symmetryTransforms(k: number): string[] {
  if (k <= 0) return [""];
  const out: string[] = [];
  for (let j = 0; j < k; j++) {
    const a = f((j * 360) / k);
    out.push(a ? `rotate(${a})` : "", a ? `rotate(${a}) scale(-1 1)` : "scale(-1 1)");
  }
  return out;
}

/** Turn raw pointer samples into a stored stroke. */
export function makeStroke(raw: Point[], colour: number, lines: number): Stroke {
  let points = simplify(raw);
  if (points.length > MAX_POINTS) points = points.slice(0, MAX_POINTS);
  return { c: colour, k: lines, p: encodePoints(points) };
}

export function isStroke(v: unknown): v is Stroke {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  return (
    Number.isInteger(s.c) &&
    (s.c as number) >= 0 &&
    Number.isInteger(s.k) &&
    (s.k as number) >= 0 &&
    (s.k as number) <= 64 &&
    Array.isArray(s.p) &&
    s.p.length >= 2 &&
    s.p.length % 2 === 0 &&
    s.p.length <= MAX_POINTS * 2 &&
    s.p.every((n) => Number.isInteger(n) && Math.abs(n) <= 500 * PRECISION * 2)
  );
}

/* ── Paint-bucket fills ──────────────────────────────────────────────── */

/** A tap with the paint bucket: re-flooded from its seed whenever it's drawn. */
export interface Fill {
  /** Colour index (the day's palette, then today's own colours). */
  c: number;
  /** Seed point, in half-units like stroke points. */
  x: number;
  y: number;
  /** Lines of symmetry when filled. */
  k: number;
  /** How many strokes existed then: later lines don't change an earlier fill. */
  n: number;
}

export function isFill(v: unknown): v is Fill {
  if (typeof v !== "object" || v === null) return false;
  const f = v as Record<string, unknown>;
  const int = (n: unknown, lo: number, hi: number) =>
    Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi;
  return (
    int(f.c, 0, 63) &&
    int(f.x, -500 * PRECISION, 500 * PRECISION) &&
    int(f.y, -500 * PRECISION, 500 * PRECISION) &&
    int(f.k, 0, 64) &&
    int(f.n, 0, 100_000)
  );
}

export const fillSeed = (f: Fill): Point => [f.x / PRECISION, f.y / PRECISION];

export function makeFill(p: Point, colour: number, lines: number, strokes: number): Fill {
  return {
    c: colour,
    x: Math.round(p[0] * PRECISION),
    y: Math.round(p[1] * PRECISION),
    k: lines,
    n: strokes,
  };
}

/* ── Strokes and fills, with undo ──────────────────────────────────────── */

export interface DrawSnapshot {
  strokes: Stroke[];
  fills: Fill[];
}

export interface DrawState extends DrawSnapshot {
  past: DrawSnapshot[];
  future: DrawSnapshot[];
}

export type DrawAction =
  | { type: "add"; stroke: Stroke }
  /** `merge`: part of the same swipe as the previous fill: one undo step. */
  | { type: "fill"; fill: Fill; merge?: boolean }
  /** Remove the colour, keep the lines. */
  | { type: "clearFills" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "clear" }
  | { type: "load"; strokes: Stroke[]; fills?: Fill[] };

const HISTORY = 100;

export const initialDraw = (strokes: Stroke[] = [], fills: Fill[] = []): DrawState => ({
  strokes,
  fills,
  past: [],
  future: [],
});

export function drawReducer(state: DrawState, action: DrawAction): DrawState {
  const now: DrawSnapshot = { strokes: state.strokes, fills: state.fills };
  const commit = (next: DrawSnapshot): DrawState => ({
    ...next,
    past: [...state.past, now].slice(-HISTORY),
    future: [],
  });
  switch (action.type) {
    case "add":
      return commit({ strokes: [...state.strokes, action.stroke], fills: state.fills });
    case "fill": {
      const next = { strokes: state.strokes, fills: [...state.fills, action.fill] };
      if (action.merge && state.past.length) return { ...next, past: state.past, future: [] };
      return commit(next);
    }
    case "clearFills":
      return state.fills.length ? commit({ strokes: state.strokes, fills: [] }) : state;
    case "undo": {
      if (!state.past.length) return state;
      const prev = state.past[state.past.length - 1];
      return { ...prev, past: state.past.slice(0, -1), future: [now, ...state.future] };
    }
    case "redo": {
      if (!state.future.length) return state;
      const [next, ...future] = state.future;
      return { ...next, past: [...state.past, now], future };
    }
    case "clear":
      return state.strokes.length || state.fills.length
        ? commit({ strokes: [], fills: [] })
        : state;
    case "load":
      return initialDraw(action.strokes, action.fills ?? []);
  }
}
