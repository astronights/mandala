// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  hasDrawing,
  loadDrawingDay,
  rememberColour,
  saveDrawing,
  flowKey,
  loadFlow,
  loadTrace,
  saveFlow,
  saveTrace,
  loadDone,
  saveDone,
  isDayProgress,
  loadPreferences,
  loadProgress,
  PREFS_KEY,
  progressKey,
  savePreferences,
  saveProgress,
  STORAGE_VERSION,
} from "./progress";

afterEach(() => vi.restoreAllMocks());

describe("day progress", () => {
  it("round-trips today's fills", () => {
    expect(saveProgress("2026-11-18", { 3: 1, 10: 0 })).toBe(true);
    const p = loadProgress("2026-11-18");
    expect(p?.fills).toEqual({ 3: 1, 10: 0 });
    expect(p?.v).toBe(STORAGE_VERSION);
  });

  it("keeps days separate", () => {
    saveProgress("2026-11-18", { 1: 1 });
    expect(loadProgress("2026-11-19")).toBeNull();
  });

  it("ignores corrupt, foreign or mismatched data", () => {
    localStorage.setItem(progressKey("2026-11-18"), "{not json");
    expect(loadProgress("2026-11-18")).toBeNull();
    localStorage.setItem(
      progressKey("2026-11-18"),
      JSON.stringify({ v: 99, date: "2026-11-18", fills: {} }),
    );
    expect(loadProgress("2026-11-18")).toBeNull();
    localStorage.setItem(
      progressKey("2026-11-18"),
      JSON.stringify({ v: STORAGE_VERSION, date: "2026-11-17", fills: {} }),
    );
    expect(loadProgress("2026-11-18")).toBeNull();
  });

  it.each([
    [{ v: STORAGE_VERSION, date: "d", fills: { a: 1 } }, false],
    [{ v: STORAGE_VERSION, date: "d", fills: { 1: -1 } }, false],
    [{ v: STORAGE_VERSION, date: "d", fills: { 1: 1.5 } }, false],
    [{ v: STORAGE_VERSION, date: "d", fills: [] }, false],
    [{ v: STORAGE_VERSION, date: "d", fills: { 1: 2 } }, true],
    [null, false],
  ])("validates %j → %s", (value, ok) => {
    expect(isDayProgress(value)).toBe(ok);
  });

  it("survives storage that throws", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceeded");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(saveProgress("2026-11-18", { 1: 1 })).toBe(false);
    expect(loadProgress("2026-11-18")).toBeNull();
    expect(savePreferences({ symmetry: 4 })).toBe(false);
    expect(loadPreferences()).toBeNull();
  });
});

describe("preferences", () => {
  it("round-trips the symmetry choice", () => {
    expect(loadPreferences()).toBeNull();
    savePreferences({ symmetry: 4 });
    expect(loadPreferences()).toEqual({ v: STORAGE_VERSION, symmetry: 4 });
  });

  it("rejects invalid preferences", () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ v: STORAGE_VERSION, symmetry: "lots" }));
    expect(loadPreferences()).toBeNull();
  });
});

describe("modes and merged preferences", () => {
  it("keeps guided and free canvases apart", () => {
    saveProgress("2026-11-18", { 1: 1 }, "guided");
    saveProgress("2026-11-18", { 2: 3 }, "free");
    expect(loadProgress("2026-11-18")?.fills).toEqual({ 1: 1 });
    expect(loadProgress("2026-11-18", "free")?.fills).toEqual({ 2: 3 });
    expect(progressKey("2026-11-18", "free")).not.toBe(progressKey("2026-11-18"));
  });

  it("saving one preference keeps the others", () => {
    savePreferences({ symmetry: 4 });
    savePreferences({ mode: "free" });
    expect(loadPreferences()).toEqual({ v: STORAGE_VERSION, symmetry: 4, mode: "free" });
  });

  it("rejects an unknown mode", () => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ v: STORAGE_VERSION, symmetry: 2, mode: "x" }));
    expect(loadPreferences()).toBeNull();
  });
});

describe("finished days", () => {
  it("remembers 'I'm done' per day and mode", () => {
    expect(loadDone("2026-11-19", "guided")).toBeNull();
    saveDone("2026-11-19", "guided", 123);
    expect(loadDone("2026-11-19", "guided")).toEqual({
      v: STORAGE_VERSION,
      date: "2026-11-19",
      mode: "guided",
      finishedAt: 123,
    });
    expect(loadDone("2026-11-19", "draw")).toBeNull();
    expect(loadDone("2026-11-20", "guided")).toBeNull();
  });

  it("accepts draw as a remembered mode", () => {
    savePreferences({ mode: "draw" });
    expect(loadPreferences()?.mode).toBe("draw");
  });
});

describe("the day's journey", () => {
  it("starts with tracing, then the day's colours, on a first visit", () => {
    expect(loadFlow("2026-12-22")).toMatchObject({ step: "draw", draw: "trace", colour: "guided" });
  });

  it("fills in the defaults for a day saved before choices had any", () => {
    saveFlow({ date: "2026-12-22", step: "draw", draw: null, colour: null });
    expect(loadFlow("2026-12-22")).toMatchObject({ draw: "trace", colour: "guided" });
  });

  it("knows whether anything was drawn today", () => {
    expect(hasDrawing("2026-12-22", "trace")).toBe(false);
    saveTrace({ date: "2026-12-22", model: 1, ink: 0, inked: "AAA=" });
    expect(hasDrawing("2026-12-22", "trace")).toBe(false);
    saveTrace({ date: "2026-12-22", model: 1, ink: 0, inked: "AQA=" });
    expect(hasDrawing("2026-12-22", "trace")).toBe(true);
    expect(hasDrawing("2026-12-22", "free")).toBe(false);
    saveDrawing("2026-12-22", [{ c: 0, k: 0, p: [0, 0, 2, 2] }]);
    expect(hasDrawing("2026-12-22", "free")).toBe(true);
    expect(hasDrawing("2026-12-22", "skip")).toBe(false);
  });

  it("starts the way the person played last time", () => {
    savePreferences({ draw: "trace", colour: "free" });
    expect(loadFlow("2026-12-22")).toMatchObject({ step: "draw", draw: "trace", colour: "free" });
    savePreferences({ draw: "skip" });
    expect(loadFlow("2026-12-23")).toMatchObject({ step: "colour", draw: "skip" });
  });

  it("keeps today's journey once it's saved", () => {
    saveFlow({ date: "2026-12-22", step: "colour", draw: "skip", colour: "free" });
    savePreferences({ draw: "trace" });
    expect(loadFlow("2026-12-22")).toMatchObject({ step: "colour", draw: "skip", colour: "free" });
  });

  it("turns old free-drawing days and choices into tracing", () => {
    saveFlow({ date: "2026-12-22", step: "draw", draw: "free", colour: "guided" });
    expect(loadFlow("2026-12-22")).toMatchObject({ step: "draw", draw: "trace" });
    savePreferences({ draw: "free" });
    expect(loadFlow("2026-12-23")).toMatchObject({ step: "draw", draw: "trace" });
  });

  it("rejects unknown choices", () => {
    localStorage.setItem(
      flowKey("2026-12-22"),
      JSON.stringify({
        v: STORAGE_VERSION,
        date: "2026-12-22",
        step: "fly",
        draw: null,
        colour: null,
      }),
    );
    expect(loadFlow("2026-12-22").step).toBe("draw");
    savePreferences({ symmetry: 4 });
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ v: STORAGE_VERSION, symmetry: 4, draw: "paint" }),
    );
    expect(loadPreferences()).toBeNull();
  });
});

describe("trace progress", () => {
  it("round-trips, and discards progress from another trace model", () => {
    saveTrace({ date: "2026-12-22", model: 1, ink: 2, inked: "AQ==" });
    expect(loadTrace("2026-12-22", 1)).toMatchObject({ ink: 2, inked: "AQ==" });
    expect(loadTrace("2026-12-22", 2)).toBeNull();
    expect(loadTrace("2026-12-23", 1)).toBeNull();
  });
});

describe("own colours", () => {
  const own = "oklch(0.7 0.09 120)";

  it("keep today's own colours with the colouring and the drawing", () => {
    saveProgress("2026-12-22", { 1: 6 }, "free", [own]);
    expect(loadProgress("2026-12-22", "free")).toMatchObject({ fills: { 1: 6 }, extra: [own] });
    saveDrawing(
      "2026-12-22",
      [{ c: 6, k: 0, p: [0, 0, 2, 2] }],
      [{ c: 6, x: 0, y: 0, k: 0, n: 1 }],
      [own],
    );
    expect(loadDrawingDay("2026-12-22")).toEqual({
      strokes: [{ c: 6, k: 0, p: [0, 0, 2, 2] }],
      fills: [{ c: 6, x: 0, y: 0, k: 0, n: 1 }],
      extra: [own],
    });
  });

  it("remember recent colours, and reject anything that isn't a picked colour", () => {
    rememberColour(own, (list, c) => [c, ...list]);
    expect(loadPreferences()?.recent).toEqual([own]);
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ v: STORAGE_VERSION, symmetry: 4, recent: ["red"] }),
    );
    expect(loadPreferences()).toBeNull();
    saveProgress("2026-12-23", { 1: 0 }, "free", ["url(x)"]);
    expect(loadProgress("2026-12-23", "free")).toBeNull();
  });
});
