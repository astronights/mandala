import { BRUSH_WIDTH, decodePoints, fillSeed, type Fill, type Point, type Stroke } from "./draw";
import { symmetricCopies } from "./trace";

/**
 * The paint bucket, as pure maths on a grid.
 *
 * Your strokes (every symmetric copy) are drawn onto a SIZE×SIZE grid as
 * walls, the mandala's circle is the outer wall, and a fill floods out from
 * the tapped point (and its symmetric copies) until it meets a wall. Only
 * shapes you've closed fill: a flood that reaches the circle (the open
 * background, or a shape with a gap) fills nothing, so fills never cover the
 * mandala. Fills are stored as seeds and re-flooded when drawn.
 */

export const SIZE = 600;
const VIEW = 1000; // view units across ([-500, 500])
const PX = SIZE / VIEW; // pixels per view unit
/** Fills stay inside the mandala's circle. */
export const FILL_RADIUS = 476;

const toPx = ([x, y]: Point): Point => [(x + VIEW / 2) * PX, (y + VIEW / 2) * PX];

/** Every symmetric copy of a stroke drawn with k lines, as view points. */
function strokeCopies(points: Point[], k: number): Point[][] {
  if (k <= 0) return [points];
  const perPoint = points.map((p) => symmetricCopies(p, k));
  return perPoint[0].map((_, c) => perPoint.map((copies) => copies[c]));
}

let outsideCache: Uint8Array | null = null;
/** 1 outside the mandala's circle. */
function outsideMask(): Uint8Array {
  if (outsideCache) return outsideCache;
  const mask = new Uint8Array(SIZE * SIZE);
  const centre = SIZE / 2;
  const rPx = FILL_RADIUS * PX;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = x + 0.5 - centre;
      const dy = y + 0.5 - centre;
      if (dx * dx + dy * dy > rPx * rPx) mask[y * SIZE + x] = 1;
    }
  }
  return (outsideCache = mask);
}

/** Walls: 1 where a stroke (or the outside of the circle) blocks a fill. */
export function wallMask(strokes: Stroke[]): Uint8Array {
  const mask = outsideMask().slice();
  // Slightly thicker than the drawn line, so a fill never leaks through it.
  const radius = (BRUSH_WIDTH / 2) * PX + 0.75;
  const r2 = radius * radius;
  const stamp = (cx: number, cy: number) => {
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(SIZE - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(SIZE - 1, Math.ceil(cy + radius));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        if (dx * dx + dy * dy <= r2) mask[y * SIZE + x] = 1;
      }
    }
  };
  for (const s of strokes) {
    for (const copy of strokeCopies(decodePoints(s.p), s.k)) {
      const px = copy.map(toPx);
      if (px.length === 1) stamp(px[0][0], px[0][1]);
      for (let i = 1; i < px.length; i++) {
        const [ax, ay] = px[i - 1];
        const [bx, by] = px[i];
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (radius * 0.5)));
        for (let t = 0; t <= steps; t++)
          stamp(ax + ((bx - ax) * t) / steps, ay + ((by - ay) * t) / steps);
      }
    }
  }
  return mask;
}

export interface FloodResult {
  filled: number;
  /** The flood reached the mandala's edge: it isn't inside a closed shape. */
  open: boolean;
}

/** Scanline flood fill from (x, y); marks reached pixels in `out`. */
export function flood(walls: Uint8Array, out: Uint8Array, x: number, y: number): FloodResult {
  const sx = Math.floor(x);
  const sy = Math.floor(y);
  if (sx < 0 || sy < 0 || sx >= SIZE || sy >= SIZE) return { filled: 0, open: false };
  const start = sy * SIZE + sx;
  if (walls[start] || out[start]) return { filled: 0, open: false };
  const outside = outsideMask();
  let open = false;
  let filled = 0;
  const stack = [start];
  while (stack.length) {
    const i = stack.pop()!;
    if (walls[i] || out[i]) continue;
    const row = Math.floor(i / SIZE);
    let l = i;
    let r = i;
    const rowStart = row * SIZE;
    const rowEnd = rowStart + SIZE - 1;
    while (l > rowStart && !walls[l - 1] && !out[l - 1]) l--;
    while (r < rowEnd && !walls[r + 1] && !out[r + 1]) r++;
    if (outside[l - 1] || outside[r + 1]) open = true;
    for (let j = l; j <= r; j++) {
      out[j] = 1;
      filled++;
      if ((row > 0 && outside[j - SIZE]) || (row < SIZE - 1 && outside[j + SIZE])) open = true;
      if (row > 0) {
        const up = j - SIZE;
        if (!walls[up] && !out[up]) stack.push(up);
      }
      if (row < SIZE - 1) {
        const down = j + SIZE;
        if (!walls[down] && !out[down]) stack.push(down);
      }
    }
  }
  return { filled, open };
}

/** The pixels one fill covers: flooded from its seed and every symmetric copy. */
export function fillMask(fill: Fill, strokes: Stroke[], walls?: Uint8Array): Uint8Array {
  walls ??= wallMask(strokes.slice(0, fill.n));
  const out = new Uint8Array(SIZE * SIZE);
  for (const p of symmetricCopies(fillSeed(fill), fill.k)) {
    const [x, y] = toPx(p);
    const one = new Uint8Array(SIZE * SIZE);
    // Seeds already inside an earlier copy's flood add nothing.
    const i = Math.floor(y) * SIZE + Math.floor(x);
    if (i >= 0 && i < SIZE * SIZE && out[i]) continue;
    if (flood(walls, one, x, y).open) continue;
    for (let k = 0; k < one.length; k++) if (one[k]) out[k] = 1;
  }
  return out;
}

export type FillCheck = "ok" | "line" | "open";

/** What a tap at this point would do: fill a closed shape, hit a line, or leak out. */
export function checkFill(p: Point, strokes: Stroke[]): FillCheck {
  const [x, y] = toPx(p);
  const walls = wallMask(strokes);
  const i = Math.floor(y) * SIZE + Math.floor(x);
  if (i < 0 || i >= SIZE * SIZE || walls[i]) return "line";
  return flood(walls, new Uint8Array(SIZE * SIZE), x, y).open ? "open" : "ok";
}

export const canFill = (p: Point, strokes: Stroke[]) => checkFill(p, strokes) === "ok";

/**
 * Paint fills into RGBA pixels, later fills over earlier ones. `rgb` turns a
 * colour index into [r, g, b]. Returns null when there is nothing to paint.
 */
export function paintFills(
  fills: Fill[],
  strokes: Stroke[],
  rgb: (colour: number) => [number, number, number] | null,
): Uint8ClampedArray<ArrayBuffer> | null {
  if (!fills.length) return null;
  const pixels = new Uint8ClampedArray(new ArrayBuffer(SIZE * SIZE * 4));
  // Fills made between the same strokes share their walls.
  const walls = new Map<number, Uint8Array>();
  for (const f of fills) {
    const colour = rgb(f.c);
    if (!colour) continue;
    let w = walls.get(f.n);
    if (!w) walls.set(f.n, (w = wallMask(strokes.slice(0, f.n))));
    const mask = fillMask(f, strokes, w);
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      pixels[i * 4] = colour[0];
      pixels[i * 4 + 1] = colour[1];
      pixels[i * 4 + 2] = colour[2];
      pixels[i * 4 + 3] = 255;
    }
  }
  return pixels;
}

/**
 * Every closed shape in a drawing, labelled: `labels[pixel]` is a shape id
 * (1, 2, …), or 0 for lines, the open background and anything outside the
 * circle. Used to colour your own drawing: a tap or swipe finds its shape
 * without flooding.
 */
export interface ShapeMap {
  labels: Int32Array;
  /** How many closed shapes there are. */
  count: number;
}

export function shapeMap(strokes: Stroke[]): ShapeMap {
  const walls = wallMask(strokes);
  const outside = outsideMask();
  const labels = new Int32Array(SIZE * SIZE); // 0 unvisited/none, -1 open, >0 closed
  const stack = new Int32Array(SIZE * SIZE);
  const members: number[] = [];
  let next = 1;
  for (let start = 0; start < labels.length; start++) {
    if (walls[start] || labels[start]) continue;
    // Flood this region, noting whether it reaches the circle's edge.
    let top = 0;
    let open = false;
    stack[top++] = start;
    labels[start] = -2; // in progress
    members.length = 0;
    while (top) {
      const i = stack[--top];
      members.push(i);
      const x = i % SIZE;
      const neighbours = [x > 0 ? i - 1 : -1, x < SIZE - 1 ? i + 1 : -1, i - SIZE, i + SIZE];
      for (const j of neighbours) {
        if (j < 0 || j >= labels.length) {
          open = true;
          continue;
        }
        if (outside[j]) open = true;
        if (walls[j] || labels[j]) continue;
        labels[j] = -2;
        stack[top++] = j;
      }
    }
    const id = open ? -1 : next++;
    for (const i of members) labels[i] = id;
  }
  for (let i = 0; i < labels.length; i++) if (labels[i] < 0) labels[i] = 0;
  return { labels, count: next - 1 };
}

/** The closed shape at a view point, or 0. */
export function shapeAt(map: ShapeMap, p: Point): number {
  const [x, y] = toPx(p);
  const i = Math.floor(y) * SIZE + Math.floor(x);
  return i >= 0 && i < SIZE * SIZE && x >= 0 && x < SIZE ? map.labels[i] : 0;
}

/** The closed shapes a fill seeded at `p` with `k` lines of symmetry colours. */
export function shapesFilledFrom(map: ShapeMap, p: Point, k: number): number[] {
  const ids = new Set<number>();
  for (const q of symmetricCopies(p, k)) {
    const id = shapeAt(map, q);
    if (id) ids.add(id);
  }
  return [...ids];
}
