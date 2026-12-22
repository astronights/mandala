import { describe, expect, it } from "vitest";
import { addDays, generateMandala } from "@/lib/mandala";
import { circle, petal } from "@/lib/mandala/geometry";
import {
  buildTraceModel,
  chunksPath,
  decodeInked,
  encodeInked,
  inkedList,
  INK_THRESHOLD,
  newProgress,
  passPoint,
  samplePath,
  symmetricCopies,
  traceShare,
  type Point,
} from "./trace";

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe("samplePath", () => {
  it("follows a circle made of two relative arcs", () => {
    const pts = samplePath(circle(10, -20, 50));
    expect(pts.length).toBeGreaterThan(40);
    for (const p of pts) expect(dist(p, [10, -20])).toBeCloseTo(50, 0);
  });

  it("follows straight lines and closes the shape", () => {
    const pts = samplePath("M 0 0 L 40 0 L 40 40 Z");
    expect(pts[0]).toEqual([0, 0]);
    expect(pts.at(-1)![0]).toBeCloseTo(0);
    expect(pts.at(-1)![1]).toBeCloseTo(0);
    for (let i = 1; i < pts.length; i++) expect(dist(pts[i], pts[i - 1])).toBeLessThanOrEqual(4.01);
  });

  it("follows cubic curves and absolute arcs, ending where the path ends", () => {
    const pts = samplePath(petal(100, 180, 0.2, 0.5, 0.3));
    // The petal's base arc returns to its start on the r=100 circle.
    const first = pts[0];
    expect(Math.hypot(...first)).toBeCloseTo(100, 0);
    expect(dist(pts.at(-1)!, first)).toBeLessThan(0.5);
    // The tip reaches r=180.
    expect(Math.max(...pts.map((p) => Math.hypot(...p)))).toBeCloseTo(180, 0);
  });

  it("ignores junk without looping forever", () => {
    expect(samplePath("")).toEqual([]);
    expect(samplePath("M 0 0 X 5 5 L 4 0").length).toBeGreaterThan(0);
  });
});

describe("symmetricCopies", () => {
  it("is just the point with symmetry off", () => {
    expect(symmetricCopies([3, 4], 0)).toEqual([[3, 4]]);
  });

  it("mirrors across the vertical axis and rotates", () => {
    const c = symmetricCopies([10, -100], 1);
    expect(c).toHaveLength(2);
    expect(c[1][0]).toBeCloseTo(-10);
    expect(c[1][1]).toBeCloseTo(-100);
    const four = symmetricCopies([0, -100], 4);
    expect(four).toHaveLength(8);
    expect(four.some(([x, y]) => Math.abs(x - 100) < 1e-9 && Math.abs(y) < 1e-9)).toBe(true);
  });
});

describe("buildTraceModel", () => {
  const m = generateMandala("2026-12-22");
  const model = buildTraceModel(m);

  it("cuts the line art into short chunks inside the view", () => {
    expect(model.chunks.length).toBeGreaterThan(m.regions.length);
    for (const c of model.chunks) {
      expect(c.pts.length).toBeGreaterThanOrEqual(2);
      for (const p of c.pts) expect(Math.hypot(...p)).toBeLessThanOrEqual(500);
    }
  });

  it("leaves out lines hidden under other pieces", () => {
    // Some outlines run under later pieces (shifted motifs over background
    // edges, front petals over back ones): those points must be missing,
    // while the piece painted last keeps every point.
    const key = ([x, y]: Point) => `${x.toFixed(6)},${y.toFixed(6)}`;
    const kept = new Set(model.chunks.flatMap((c) => c.pts.map(key)));
    const d = new Map(m.shapes.map((s) => [s.id, s.d]));
    const view = (i: number) => {
      const r = m.regions[i];
      const a = ((r.rotate - 90) * Math.PI) / 180;
      return samplePath(d.get(r.shape)!).map(
        ([x, y]) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)] as Point,
      );
    };
    const dropped = m.regions.reduce(
      (n, _, i) => n + view(i).filter((p) => !kept.has(key(p))).length,
      0,
    );
    expect(dropped).toBeGreaterThan(0);
    const last = m.regions.length - 1; // painted last: nothing covers it
    expect(view(last).every((p) => kept.has(key(p)))).toBe(true);
  });

  it("indexes every point", () => {
    let indexed = 0;
    for (const list of model.grid.values()) indexed += list.length;
    expect(indexed).toBe(model.totalPoints);
  });
});

describe("tracing", () => {
  const m = generateMandala("2026-12-22");
  const model = buildTraceModel(m);
  const chunk = model.chunks[Math.floor(model.chunks.length / 2)];

  it("inks a chunk when the finger follows it", () => {
    const progress = newProgress(model);
    const inked: number[] = [];
    for (const p of chunk.pts) inked.push(...passPoint(model, progress, p, 0, 6));
    expect(inked).toContain(model.chunks.indexOf(chunk));
    expect(progress.inkedCount).toBe(inked.length);
    expect(traceShare(model, progress)).toBeGreaterThan(0);
  });

  it("doesn't ink anything far from the lines", () => {
    const progress = newProgress(model);
    expect(passPoint(model, progress, [9999, 9999], 0, 6)).toEqual([]);
  });

  it("only inks once most of a chunk has been passed", () => {
    const progress = newProgress(model);
    const idx = model.chunks.indexOf(chunk);
    const few = Math.floor(chunk.pts.length * INK_THRESHOLD) - 1;
    for (const p of chunk.pts.slice(0, Math.max(0, few))) passPoint(model, progress, p, 0, 0.5);
    expect(progress.inked[idx]).toBe(0);
  });

  /** Follow a chunk point by point, moving in the line's own direction (or across it). */
  const follow = (lines: number, how: "along" | "across" | "back") => {
    const progress = newProgress(model);
    const pts = how === "back" ? [...chunk.pts].reverse() : chunk.pts;
    pts.forEach((p, k) => {
      const a = pts[Math.max(0, k - 1)];
      const b = pts[Math.min(pts.length - 1, k + 1)];
      const d: [number, number] = [b[0] - a[0], b[1] - a[1]];
      passPoint(model, progress, p, lines, 6, how === "across" ? [-d[1], d[0]] : d);
    });
    return progress;
  };

  it("inks only when the finger moves along the line, not across it", () => {
    const idx = model.chunks.indexOf(chunk);
    expect(follow(0, "across").inked[idx]).toBe(0);
    expect(follow(0, "along").inked[idx]).toBe(1);
    expect(follow(0, "back").inked[idx]).toBe(1); // either way along the line counts
  });

  it("a straight swipe across the whole mandala inks very little", () => {
    const progress = newProgress(model);
    const tol = 9 * 2.86; // 9px on a phone
    for (let x = -480; x <= 480; x += tol / 2) passPoint(model, progress, [x, 13], 0, tol, [1, 0]);
    expect(progress.inkedCount / model.chunks.length).toBeLessThan(0.03);
  });

  it("checks direction in every mirrored copy", () => {
    const mirrored = follow(m.symmetry, "along");
    expect(mirrored.inked[model.chunks.indexOf(chunk)]).toBe(1);
    expect(mirrored.inkedCount).toBeGreaterThanOrEqual(m.symmetry);
  });

  it("inks the symmetric copies too", () => {
    const solo = newProgress(model);
    const mirrored = newProgress(model);
    for (const p of chunk.pts) {
      passPoint(model, solo, p, 0, 6);
      passPoint(model, mirrored, p, m.symmetry, 6);
    }
    expect(mirrored.inkedCount).toBeGreaterThanOrEqual(solo.inkedCount * m.symmetry);
  });

  it("can trace the whole mandala", () => {
    const progress = newProgress(model);
    for (const c of model.chunks) for (const p of c.pts) passPoint(model, progress, p, 0, 3);
    expect(traceShare(model, progress)).toBe(1);
  });

  it("restores saved progress", () => {
    const progress = newProgress(model, [0, 2, 2, -1, 99999]);
    expect(inkedList(progress)).toEqual([0, 2]);
    expect(progress.inkedCount).toBe(2);
  });

  it("draws inked chunks as one path", () => {
    expect(chunksPath(model, [0, 1])).toMatch(/^M-?\d/);
    expect(chunksPath(model, [])).toBe("");
  });
});

describe("encode/decode inked chunks", () => {
  it("round-trips compactly", () => {
    const inked = [0, 1, 7, 8, 63, 900];
    const s = encodeInked(inked, 1000);
    expect(s.length).toBeLessThan(200);
    expect(decodeInked(s, 1000)).toEqual(inked);
  });

  it("drops out-of-range chunks and survives junk", () => {
    expect(decodeInked(encodeInked([5, 2000], 1000), 10)).toEqual([5]);
    expect(decodeInked("%%%", 10)).toEqual([]);
  });
});

describe("performance", () => {
  it("builds the model quickly for a range of days", () => {
    let d = "2026-12-22";
    let worst = 0;
    for (let i = 0; i < 20; i++, d = addDays(d, 1)) {
      const m = generateMandala(d);
      const t = performance.now();
      buildTraceModel(m);
      worst = Math.max(worst, performance.now() - t);
    }
    // Generous for CI machines; a phone is slower, so keep an eye on this.
    expect(worst).toBeLessThan(400);
  });
});
