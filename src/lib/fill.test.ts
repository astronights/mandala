import { describe, expect, it } from "vitest";
import { encodePoints, makeFill, type Point, type Stroke } from "./draw";
import {
  canFill,
  checkFill,
  fillMask,
  flood,
  paintFills,
  shapeAt,
  shapeMap,
  shapesFilledFrom,
  SIZE,
  wallMask,
} from "./fill";

const count = (m: Uint8Array) => m.reduce((n, v) => n + v, 0);
const stroke = (pts: Point[], k = 0, c = 0): Stroke => ({ c, k, p: encodePoints(pts) });

/** A closed square around the point (cx, cy), in view units. */
const square = (cx: number, cy: number, half: number, k = 0): Stroke =>
  stroke(
    [
      [cx - half, cy - half],
      [cx + half, cy - half],
      [cx + half, cy + half],
      [cx - half, cy + half],
      [cx - half, cy - half],
    ],
    k,
  );

describe("wallMask", () => {
  it("walls off everything outside the mandala's circle", () => {
    const walls = wallMask([]);
    expect(walls[0]).toBe(1); // a corner
    expect(walls[(SIZE / 2) * SIZE + SIZE / 2]).toBe(0); // the centre
  });

  it("draws strokes, and their symmetric copies, as walls", () => {
    const one = count(
      wallMask([
        stroke([
          [0, -200],
          [0, -100],
        ]),
      ]),
    );
    const mirrored = count(
      wallMask([
        stroke(
          [
            [50, -200],
            [50, -100],
          ],
          4,
        ),
      ]),
    );
    const none = count(wallMask([]));
    expect(one).toBeGreaterThan(none);
    expect(mirrored - none).toBeGreaterThan(6 * (one - none));
  });
});

describe("flood", () => {
  it("fills inside a closed shape and stops at its walls", () => {
    const strokes = [square(0, -200, 60)];
    const mask = fillMask(makeFill([0, -200], 1, 0, 1), strokes);
    const inside = count(mask);
    // About the square's inner area in pixels (120 units across, 0.6 px/unit).
    expect(inside).toBeGreaterThan(0.6 * (120 * 0.6) ** 2);
    expect(inside).toBeLessThan((120 * 0.6) ** 2);
  });

  it("never fills the open background or a shape with a gap", () => {
    const strokes = [square(0, -200, 60)];
    expect(count(fillMask(makeFill([0, 300], 1, 0, 1), strokes))).toBe(0);
    expect(checkFill([0, 300], strokes)).toBe("open");
    const gap = stroke([
      [-60, 100],
      [60, 100],
      [60, 220],
      [-60, 220],
      [-60, 150], // stops short of closing
    ]);
    expect(checkFill([0, 160], [gap])).toBe("open");
    expect(checkFill([0, -200], strokes)).toBe("ok");
  });

  it("does nothing on a line or outside the circle", () => {
    const strokes = [square(0, -200, 60)];
    expect(count(fillMask(makeFill([-60, -200], 1, 0, 1), strokes))).toBe(0);
    expect(count(fillMask(makeFill([495, 495], 1, 0, 1), strokes))).toBe(0);
    expect(canFill([-60, -200], strokes)).toBe(false);
    expect(checkFill([-60, -200], strokes)).toBe("line");
    expect(canFill([0, -200], strokes)).toBe(true);
    expect(flood(new Uint8Array(SIZE * SIZE), new Uint8Array(SIZE * SIZE), -5, 10).filled).toBe(0);
  });

  it("fills every mirrored copy of a shape", () => {
    const strokes = [square(0, -200, 60, 4)];
    const solo = count(fillMask(makeFill([0, -200], 1, 0, 1), strokes));
    const all = count(fillMask(makeFill([0, -200], 1, 4, 1), strokes));
    expect(all).toBeGreaterThan(3.5 * solo);
  });

  it("ignores strokes drawn after the fill", () => {
    const before = [square(0, -200, 60)];
    const after = [
      ...before,
      stroke([
        [-70, -200],
        [70, -200],
      ]),
    ];
    const f = makeFill([0, -230], 1, 0, 1);
    expect(count(fillMask(f, after))).toBe(count(fillMask(f, before)));
  });
});

describe("paintFills", () => {
  it("paints later fills over earlier ones, in each fill's colour", () => {
    // A small square inside a big one: fill the ring between them, then the middle.
    const strokes = [square(0, -150, 120), square(0, -150, 40)];
    const rgb = (c: number) =>
      (c === 1 ? [10, 20, 30] : [200, 100, 50]) as [number, number, number];
    const px = paintFills(
      [makeFill([0, -230], 2, 0, 2), makeFill([0, -150], 1, 0, 2)],
      strokes,
      rgb,
    )!;
    const at = (vx: number, vy: number) => {
      const i = (Math.floor((vy + 500) * 0.6) * SIZE + Math.floor((vx + 500) * 0.6)) * 4;
      return [px[i], px[i + 1], px[i + 2], px[i + 3]];
    };
    expect(at(0, -150)).toEqual([10, 20, 30, 255]);
    expect(at(0, -230)).toEqual([200, 100, 50, 255]);
    expect(at(0, 300)[3]).toBe(0);
  });

  it("paints nothing without fills, or for unknown colours", () => {
    expect(paintFills([], [], () => [0, 0, 0])).toBeNull();
    const px = paintFills([makeFill([0, 0], 9, 0, 0)], [], () => null)!;
    expect(px.some((v) => v !== 0)).toBe(false);
  });
});

describe("shapeMap", () => {
  it("numbers each closed shape, and leaves lines and the open background unnumbered", () => {
    const strokes = [square(0, -200, 60), square(0, 200, 60)];
    const map = shapeMap(strokes);
    expect(map.count).toBe(2);
    const a = shapeAt(map, [0, -200]);
    const b = shapeAt(map, [0, 200]);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(0);
    expect(a).not.toBe(b);
    expect(shapeAt(map, [0, 0])).toBe(0); // background
    expect(shapeAt(map, [-60, -200])).toBe(0); // on a line
    expect(shapeAt(map, [499, 499])).toBe(0); // outside the circle
    expect(shapeAt(map, [-900, 0])).toBe(0); // off the grid
  });

  it("has no shapes for an empty drawing or one with only open lines", () => {
    expect(shapeMap([]).count).toBe(0);
    const line = stroke([
      [-100, 0],
      [100, 0],
    ]);
    expect(shapeMap([line]).count).toBe(0);
  });

  it("finds every mirrored shape a symmetric fill colours", () => {
    const strokes = [square(0, -200, 60, 4)];
    const map = shapeMap(strokes);
    expect(map.count).toBe(4); // a square centred on a mirror line is its own mirror copy
    expect(shapesFilledFrom(map, [0, -200], 4)).toHaveLength(4);
    expect(shapesFilledFrom(map, [0, -200], 0)).toHaveLength(1);
    expect(shapesFilledFrom(map, [0, 0], 4)).toHaveLength(0);
  });
});
