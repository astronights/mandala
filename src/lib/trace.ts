import type { Mandala } from "@/lib/mandala";

/**
 * Trace: redraw the day's mandala by following its lines.
 *
 * The line art is cut into short chunks (in the SVG's view coordinates, the
 * same space as drawing). A chunk inks in once a finger has passed close to
 * most of its points. Lines hidden under other pieces (a petal covering a
 * background ring) are left out, so everything traceable is visible.
 */

export type Point = [number, number];

export interface TraceChunk {
  pts: Point[];
  /** The region whose outline this is. */
  region: number;
}

/**
 * A "line" to trace: every chunk of one design group (a ring, a set of
 * petals), so tracing one copy inks them all. Lines are ordered from the
 * centre out, and traced one at a time.
 */
export interface TraceLine {
  chunks: number[];
  /** Mean distance from the centre, for ordering. */
  radius: number;
}

export interface TraceModel {
  chunks: TraceChunk[];
  /** Start offset of each chunk's points in the flat point arrays. */
  offsets: number[];
  totalPoints: number;
  /** Spatial index of every chunk point: cell key -> flat point indices. */
  grid: Map<string, number[]>;
  /** Flat point index -> chunk index. */
  chunkOf: Int32Array;
  xs: Float64Array;
  ys: Float64Array;
  /** Unit direction of the line at each point (0, 0 where a chunk is a single point). */
  tx: Float64Array;
  ty: Float64Array;
  /** Lines from the centre out, and each chunk's line. */
  lines: TraceLine[];
  lineOf: Int32Array;
}

/** Bump when chunking changes, so saved progress from an older model is discarded. */
export const TRACE_MODEL_VERSION = 1;
const SAMPLE_STEP = 4; // view units between sampled points
const CHUNK_LENGTH = 28; // view units per chunk
const CELL = 8; // spatial grid cell size
const HIDDEN_MARGIN = 2; // a point this close to a covering edge still counts as visible
/** Share of a chunk's points that must be passed for it to ink. */
export const INK_THRESHOLD = 0.6;
/**
 * A point only counts when the finger moves along the line there, within
 * about 45°: crossing a line, or sweeping over an area, never inks it.
 */
export const MIN_ALIGNMENT = Math.SQRT1_2;

/* ── Sampling SVG paths (the subset the generator emits) ───────────────── */

function sampleLine(out: Point[], a: Point, b: Point) {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / SAMPLE_STEP));
  for (let i = 1; i <= n; i++)
    out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
}

function sampleCubic(out: Point[], p0: Point, p1: Point, p2: Point, p3: Point) {
  const approx =
    Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) +
    Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) +
    Math.hypot(p3[0] - p2[0], p3[1] - p2[1]);
  const n = Math.max(2, Math.ceil(approx / SAMPLE_STEP));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
}

/** SVG elliptical arc, endpoint form (implementation notes, F.6.5), no axis rotation. */
function sampleArc(
  out: Point[],
  from: Point,
  rxIn: number,
  ryIn: number,
  large: boolean,
  sweep: boolean,
  to: Point,
) {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) return sampleLine(out, from, to);
  const dx = (from[0] - to[0]) / 2;
  const dy = (from[1] - to[1]) / 2;
  const lambda = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * dy * dy - ry * ry * dx * dx;
  const den = rx * rx * dy * dy + ry * ry * dx * dx;
  let k = Math.sqrt(Math.max(0, num / den));
  if (large === sweep) k = -k;
  const cxp = (k * rx * dy) / ry;
  const cyp = (-k * ry * dx) / rx;
  const cx = cxp + (from[0] + to[0]) / 2;
  const cy = cyp + (from[1] + to[1]) / 2;
  const angle = (ux: number, uy: number, vx: number, vy: number) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const t1 = angle(1, 0, (dx - cxp) / rx, (dy - cyp) / ry);
  let dt = angle((dx - cxp) / rx, (dy - cyp) / ry, (-dx - cxp) / rx, (-dy - cyp) / ry);
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(2, Math.ceil((Math.abs(dt) * Math.max(rx, ry)) / SAMPLE_STEP));
  for (let i = 1; i <= n; i++) {
    const t = t1 + (dt * i) / n;
    out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
}

/** Points along a path made of M/L/C/A/Z (absolute) and l/a (relative). */
export function samplePath(d: string): Point[] {
  const tokens = d.match(/[MLCAZmlcaz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  const out: Point[] = [];
  let i = 0;
  let cur: Point = [0, 0];
  let start: Point = [0, 0];
  let cmd = "";
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) cmd = tokens[i++];
    switch (cmd) {
      case "M":
      case "m": {
        const x = num();
        const y = num();
        cur = cmd === "m" ? [cur[0] + x, cur[1] + y] : [x, y];
        start = cur;
        out.push(cur);
        cmd = cmd === "m" ? "l" : "L";
        break;
      }
      case "L":
      case "l": {
        const x = num();
        const y = num();
        const next: Point = cmd === "l" ? [cur[0] + x, cur[1] + y] : [x, y];
        sampleLine(out, cur, next);
        cur = next;
        break;
      }
      case "C": {
        const p1: Point = [num(), num()];
        const p2: Point = [num(), num()];
        const p3: Point = [num(), num()];
        sampleCubic(out, cur, p1, p2, p3);
        cur = p3;
        break;
      }
      case "A":
      case "a": {
        const rx = num();
        const ry = num();
        num(); // x-axis rotation: always 0 in generated shapes
        const large = num() !== 0;
        const sweep = num() !== 0;
        const x = num();
        const y = num();
        const next: Point = cmd === "a" ? [cur[0] + x, cur[1] + y] : [x, y];
        sampleArc(out, cur, rx, ry, large, sweep, next);
        cur = next;
        break;
      }
      case "Z":
      case "z":
        if (Math.hypot(cur[0] - start[0], cur[1] - start[1]) > 0.01) sampleLine(out, cur, start);
        cur = start;
        break;
      default:
        i++; // unknown token: skip rather than loop forever
    }
  }
  return out;
}

/* ── Geometry helpers ──────────────────────────────────────────────────── */

/** Local shape frame -> view: the region's rotation, then the mandala's −90°. */
function toView(points: Point[], rotateDeg: number): Point[] {
  const a = ((rotateDeg - 90) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return points.map(([x, y]) => [x * c - y * s, x * s + y * c]);
}

interface Poly {
  pts: Point[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function polyOf(pts: Point[]): Poly {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of pts) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { pts, minX, minY, maxX, maxY };
}

function inside(p: Point, poly: Point[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function nearEdge(p: Point, poly: Point[], margin: number): boolean {
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j];
    const [bx, by] = poly[i];
    const vx = bx - ax;
    const vy = by - ay;
    const len2 = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - ax) * vx + (p[1] - ay) * vy) / len2));
    if (Math.hypot(p[0] - (ax + t * vx), p[1] - (ay + t * vy)) <= margin) return true;
  }
  return false;
}

const cellKey = (cx: number, cy: number) => `${cx},${cy}`;

/* ── The model ─────────────────────────────────────────────────────────── */

export function buildTraceModel(m: Mandala): TraceModel {
  const d = new Map(m.shapes.map((s) => [s.id, s.d]));
  const outlines = m.regions.map((r) => toView(samplePath(d.get(r.shape) ?? ""), r.rotate));
  const polys = outlines.map(polyOf);

  // A point on region i's outline is hidden if a region painted later covers it.
  const hidden = (p: Point, i: number) => {
    for (let j = i + 1; j < polys.length; j++) {
      const q = polys[j];
      if (p[0] < q.minX || p[0] > q.maxX || p[1] < q.minY || p[1] > q.maxY) continue;
      if (inside(p, q.pts) && !nearEdge(p, q.pts, HIDDEN_MARGIN)) return true;
    }
    return false;
  };

  const chunks: TraceChunk[] = [];
  outlines.forEach((pts, i) => {
    let run: Point[] = [];
    let length = 0;
    const flush = () => {
      if (run.length >= 2) chunks.push({ pts: run, region: i });
      run = [];
      length = 0;
    };
    for (const p of pts) {
      if (hidden(p, i)) {
        flush();
        continue;
      }
      if (run.length)
        length += Math.hypot(p[0] - run[run.length - 1][0], p[1] - run[run.length - 1][1]);
      run.push(p);
      if (length >= CHUNK_LENGTH) {
        const last = run[run.length - 1];
        flush();
        run.push(last); // chunks join up, with no gaps between them
      }
    }
    flush();
  });

  const offsets: number[] = [];
  let total = 0;
  for (const c of chunks) {
    offsets.push(total);
    total += c.pts.length;
  }
  const xs = new Float64Array(total);
  const ys = new Float64Array(total);
  const chunkOf = new Int32Array(total);
  const tx = new Float64Array(total);
  const ty = new Float64Array(total);
  const grid = new Map<string, number[]>();
  chunks.forEach((c, ci) => {
    c.pts.forEach(([x, y], k) => {
      const idx = offsets[ci] + k;
      xs[idx] = x;
      ys[idx] = y;
      chunkOf[idx] = ci;
      // The line's direction here, from its neighbours along the chunk.
      const a = c.pts[Math.max(0, k - 1)];
      const b = c.pts[Math.min(c.pts.length - 1, k + 1)];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len > 0) {
        tx[idx] = (b[0] - a[0]) / len;
        ty[idx] = (b[1] - a[1]) / len;
      }
      const key = cellKey(Math.floor(x / CELL), Math.floor(y / CELL));
      let list = grid.get(key);
      if (!list) grid.set(key, (list = []));
      list.push(idx);
    });
  });

  // Group chunks into lines by design group, ordered from the centre out.
  const byGroup = new Map<string, number[]>();
  chunks.forEach((c, ci) => {
    const g = m.regions[c.region].group;
    let list = byGroup.get(g);
    if (!list) byGroup.set(g, (list = []));
    list.push(ci);
  });
  const sorted: TraceLine[] = [...byGroup.values()]
    .map((list) => {
      let sum = 0;
      let count = 0;
      for (const ci of list) {
        for (const [x, y] of chunks[ci].pts) {
          sum += Math.hypot(x, y);
          count++;
        }
      }
      return { chunks: list, radius: count ? sum / count : 0 };
    })
    .sort((a, b) => a.radius - b.radius);
  // Tiny lines (like a little centre flower) are fiddly on a phone: each joins
  // the line after it, and finishes itself once that one is traced.
  const copyLength = (l: TraceLine) => (l.chunks.length * CHUNK_LENGTH) / Math.max(1, m.symmetry);
  const merged: TraceLine[] = [];
  let carry: TraceLine | null = null;
  for (const l of sorted) {
    const line: TraceLine = carry
      ? { chunks: [...carry.chunks, ...l.chunks], radius: carry.radius }
      : l;
    carry = copyLength(line) < MIN_LINE_LENGTH ? line : null;
    if (!carry) merged.push(line);
  }
  if (carry) {
    if (merged.length) merged[merged.length - 1].chunks.push(...carry.chunks);
    else merged.push(carry);
  }
  const lines = merged;
  const lineOf = new Int32Array(chunks.length);
  lines.forEach((l, li) => l.chunks.forEach((ci) => (lineOf[ci] = li)));

  return { chunks, offsets, totalPoints: total, grid, chunkOf, xs, ys, tx, ty, lines, lineOf };
}

/* ── Tracing progress ──────────────────────────────────────────────────── */

export interface TraceProgress {
  /** Per point: passed by a finger. */
  hits: Uint8Array;
  /** Per chunk: inked. */
  inked: Uint8Array;
  inkedCount: number;
}

export function newProgress(model: TraceModel, inkedChunks: number[] = []): TraceProgress {
  const inked = new Uint8Array(model.chunks.length);
  const hits = new Uint8Array(model.totalPoints);
  let inkedCount = 0;
  for (const c of inkedChunks) {
    if (c < 0 || c >= inked.length || inked[c]) continue;
    inked[c] = 1;
    inkedCount++;
    hits.fill(1, model.offsets[c], model.offsets[c] + model.chunks[c].pts.length);
  }
  return { hits, inked, inkedCount };
}

/** Every symmetric copy of a point drawn with k lines (view frame: mirror across x = 0). */
export function symmetricCopies([x, y]: Point, k: number): Point[] {
  if (k <= 0) return [[x, y]];
  const out: Point[] = [];
  for (let j = 0; j < k; j++) {
    const a = (2 * Math.PI * j) / k;
    const c = Math.cos(a);
    const s = Math.sin(a);
    out.push([x * c - y * s, x * s + y * c]);
    out.push([-x * c - y * s, -x * s + y * c]); // mirrored, then rotated
  }
  return out;
}

/**
 * The finger passed `p` (and all its symmetric copies), moving in direction
 * `dir`. Marks nearby points running the same way and returns the chunks
 * that inked as a result. Without `dir`, direction isn't checked. Mutates
 * `progress`.
 */
export function passPoint(
  model: TraceModel,
  progress: TraceProgress,
  p: Point,
  lines: number,
  tolerance: number,
  dir?: Point,
): number[] {
  const newly: number[] = [];
  const reach = Math.ceil(tolerance / CELL);
  const tol2 = tolerance * tolerance;
  const touched = new Set<number>();
  const dirLen = dir ? Math.hypot(dir[0], dir[1]) : 0;
  const copies = symmetricCopies(p, lines);
  // Each copy's direction: mirrors and rotations turn the finger's direction too.
  const ahead = dirLen
    ? symmetricCopies([p[0] + dir![0] / dirLen, p[1] + dir![1] / dirLen], lines)
    : null;
  for (let ci = 0; ci < copies.length; ci++) {
    const [x, y] = copies[ci];
    const dx = ahead ? ahead[ci][0] - x : 0;
    const dy = ahead ? ahead[ci][1] - y : 0;
    const cx = Math.floor(x / CELL);
    const cy = Math.floor(y / CELL);
    for (let gx = cx - reach; gx <= cx + reach; gx++) {
      for (let gy = cy - reach; gy <= cy + reach; gy++) {
        const list = model.grid.get(cellKey(gx, gy));
        if (!list) continue;
        for (const idx of list) {
          if (progress.hits[idx]) continue;
          const ddx = model.xs[idx] - x;
          const ddy = model.ys[idx] - y;
          if (ddx * ddx + ddy * ddy <= tol2) {
            const t = model.tx[idx] * dx + model.ty[idx] * dy;
            if (ahead && (model.tx[idx] || model.ty[idx]) && Math.abs(t) < MIN_ALIGNMENT) {
              continue; // crossing the line here, not following it
            }
            progress.hits[idx] = 1;
            touched.add(model.chunkOf[idx]);
          }
        }
      }
    }
  }
  for (const c of touched) {
    if (progress.inked[c]) continue;
    const start = model.offsets[c];
    const n = model.chunks[c].pts.length;
    let hit = 0;
    for (let k = 0; k < n; k++) hit += progress.hits[start + k];
    if (hit / n >= INK_THRESHOLD) {
      progress.inked[c] = 1;
      progress.inkedCount++;
      newly.push(c);
    }
  }
  return newly;
}

export const traceShare = (model: TraceModel, progress: TraceProgress) =>
  model.chunks.length ? progress.inkedCount / model.chunks.length : 0;

/** SVG path for the given chunks (polylines). */
export function chunksPath(model: TraceModel, chunks: Iterable<number>): string {
  const f = (n: number) => Math.round(n * 10) / 10;
  let d = "";
  for (const c of chunks) {
    const pts = model.chunks[c]?.pts;
    if (!pts) continue;
    d += `M${f(pts[0][0])} ${f(pts[0][1])}`;
    for (let k = 1; k < pts.length; k++) d += `L${f(pts[k][0])} ${f(pts[k][1])}`;
  }
  return d;
}

export function inkedList(progress: TraceProgress): number[] {
  const out: number[] = [];
  progress.inked.forEach((v, i) => {
    if (v) out.push(i);
  });
  return out;
}

/* ── Compact storage of inked chunks ───────────────────────────────────── */

export function encodeInked(inked: number[], total: number): string {
  const bytes = new Uint8Array(Math.ceil(total / 8));
  for (const c of inked) if (c >= 0 && c < total) bytes[c >> 3] |= 1 << (c & 7);
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
}

export function decodeInked(encoded: string, total: number): number[] {
  try {
    const s = atob(encoded);
    const out: number[] = [];
    for (let i = 0; i < s.length; i++) {
      const b = s.charCodeAt(i);
      for (let bit = 0; bit < 8; bit++) {
        const c = i * 8 + bit;
        if (b & (1 << bit) && c < total) out.push(c);
      }
    }
    return out;
  } catch {
    return [];
  }
}

const models = new WeakMap<Mandala, TraceModel>();

/** The trace model for a mandala, built once and shared (it takes ~50 ms). */
export function traceModelFor(m: Mandala): TraceModel {
  let model = models.get(m);
  if (!model) models.set(m, (model = buildTraceModel(m)));
  return model;
}

/* ── Lines, one at a time ──────────────────────────────────────────────── */

/** Lines shorter than this (per copy, view units) join the next line. */
export const MIN_LINE_LENGTH = 90;

/** A line is finished once this share of it is inked; the rest then inks itself. */
export const LINE_DONE = 0.85;

/** Share of a line's chunks inked, 0..1. */
export function lineShare(model: TraceModel, progress: TraceProgress, line: number): number {
  const list = model.lines[line].chunks;
  let n = 0;
  for (const c of list) n += progress.inked[c];
  return list.length ? n / list.length : 1;
}

/**
 * Finish any line that's nearly traced: its last little gaps (often tiny,
 * fiddly bits) ink themselves. Returns the chunks this inked and the lines
 * it finished. Mutates `progress`.
 */
export function settleLines(
  model: TraceModel,
  progress: TraceProgress,
  touched: Iterable<number>,
): { chunks: number[]; lines: number[] } {
  const out = { chunks: [] as number[], lines: [] as number[] };
  const lines = new Set<number>();
  for (const c of touched) lines.add(model.lineOf[c]);
  for (const li of lines) {
    const list = model.lines[li].chunks;
    // A line that just changed and is now whole was finished by this stroke.
    if (list.every((c) => progress.inked[c])) {
      out.lines.push(li);
      continue;
    }
    if (lineShare(model, progress, li) < LINE_DONE) continue;
    for (const c of list) {
      if (progress.inked[c]) continue;
      progress.inked[c] = 1;
      progress.inkedCount++;
      out.chunks.push(c);
    }
    out.lines.push(li);
  }
  return out;
}

/** The line to trace next: the first, from the centre out, that isn't finished. */
export function nextLine(model: TraceModel, inked: ArrayLike<number>): number | null {
  for (let li = 0; li < model.lines.length; li++) {
    if (model.lines[li].chunks.some((c) => !inked[c])) return li;
  }
  return null;
}

/**
 * Ink that hasn't made a whole chunk yet: runs of passed points, so the ink
 * follows the finger smoothly instead of appearing a chunk at a time.
 */
export function partialPath(model: TraceModel, progress: TraceProgress): string {
  let d = "";
  model.chunks.forEach((c, ci) => {
    if (progress.inked[ci]) return;
    const start = model.offsets[ci];
    let run: Point[] = [];
    const flush = () => {
      if (run.length >= 2) {
        d += `M${run.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}`;
      }
      run = [];
    };
    for (let k = 0; k < c.pts.length; k++) {
      if (progress.hits[start + k]) run.push(c.pts[k]);
      else flush();
    }
    flush();
  });
  return d;
}
