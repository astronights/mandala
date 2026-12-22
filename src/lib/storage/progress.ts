import { readJSON, removeKey, writeJSON } from "./local";
import { isFill, isStroke, type Fill, type Stroke } from "@/lib/draw";
import { isOwnColour } from "@/lib/colours";

/** Today's colouring, saved as the user goes so a refresh never loses work. */

export const STORAGE_VERSION = 1;

export interface DayProgress {
  v: number;
  date: string;
  /** region index -> colour index (the day's palette, then `extra`) */
  fills: Record<string, number>;
  /** Your own colours used today, after the day's palette in colour order. */
  extra?: string[];
  updatedAt: number;
}

export type ColourMode = "guided" | "free";
/** Everything the day can be played as. */
export type PlayMode = ColourMode | "draw";
export const PLAY_MODES: readonly PlayMode[] = ["guided", "free", "draw"];

/** The day's first part: trace the lines, draw freely, or skip it. */
export type DrawStyle = "trace" | "free" | "skip";
export const DRAW_STYLES: readonly DrawStyle[] = ["trace", "free", "skip"];
/** The day's second part: the day's colours, or your own. */
export type ColourStyle = ColourMode;
export const COLOUR_STYLES: readonly ColourStyle[] = ["guided", "free"];

export interface Preferences {
  v: number;
  /** Preferred lines of symmetry; Infinity-like values mean "full". */
  symmetry: number;
  /** Older single-mode choice, kept so stored preferences stay valid. */
  mode?: PlayMode;
  /** How the person drew and coloured last time: tomorrow starts the same way. */
  draw?: DrawStyle;
  colour?: ColourStyle;
  /** Your most recently picked own colours, newest first. */
  recent?: string[];
}

/** Each mode keeps its own canvas, so switching never mixes them. */
export const progressKey = (date: string, mode: ColourMode = "guided") =>
  `mandala:v${STORAGE_VERSION}:day:${date}${mode === "free" ? ":free" : ""}`;
export const PREFS_KEY = `mandala:v${STORAGE_VERSION}:prefs`;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function isDayProgress(v: unknown): v is DayProgress {
  if (!isRecord(v) || v.v !== STORAGE_VERSION || typeof v.date !== "string") return false;
  if (!isRecord(v.fills)) return false;
  if (v.extra !== undefined && !(Array.isArray(v.extra) && v.extra.every(isOwnColour)))
    return false;
  return Object.entries(v.fills).every(
    ([k, n]) => /^\d+$/.test(k) && Number.isInteger(n) && (n as number) >= 0,
  );
}

export function isPreferences(v: unknown): v is Preferences {
  return (
    isRecord(v) &&
    v.v === STORAGE_VERSION &&
    typeof v.symmetry === "number" &&
    (v.mode === undefined || PLAY_MODES.includes(v.mode as PlayMode)) &&
    (v.draw === undefined || DRAW_STYLES.includes(v.draw as DrawStyle)) &&
    (v.colour === undefined || COLOUR_STYLES.includes(v.colour as ColourStyle)) &&
    (v.recent === undefined ||
      (Array.isArray(v.recent) && v.recent.length <= 10 && v.recent.every(isOwnColour)))
  );
}

export function loadProgress(date: string, mode: ColourMode = "guided"): DayProgress | null {
  const p = readJSON(progressKey(date, mode), isDayProgress);
  return p && p.date === date ? p : null;
}

export function saveProgress(
  date: string,
  fills: Record<string, number>,
  mode: ColourMode = "guided",
  extra: string[] = [],
): boolean {
  const value: DayProgress = {
    v: STORAGE_VERSION,
    date,
    fills,
    ...(extra.length ? { extra } : {}),
    updatedAt: Date.now(),
  };
  return writeJSON(progressKey(date, mode), value);
}

export function loadPreferences(): Preferences | null {
  return readJSON(PREFS_KEY, isPreferences);
}

/** Merges into the saved preferences, so saving one setting keeps the others. */
export function savePreferences(prefs: Partial<Omit<Preferences, "v">>): boolean {
  const current = loadPreferences();
  return writeJSON(PREFS_KEY, {
    symmetry: 0, // no symmetry until you choose some
    ...(current ?? {}),
    ...prefs,
    v: STORAGE_VERSION,
  });
}

/** "I'm done" for a day and mode: shown as finished when the day is reopened. */
export interface DayDone {
  v: number;
  date: string;
  mode: PlayMode;
  finishedAt: number;
}

export const doneKey = (date: string, mode: PlayMode) =>
  `mandala:v${STORAGE_VERSION}:done:${date}:${mode}`;

export function isDayDone(v: unknown): v is DayDone {
  return (
    isRecord(v) &&
    v.v === STORAGE_VERSION &&
    typeof v.date === "string" &&
    PLAY_MODES.includes(v.mode as PlayMode) &&
    typeof v.finishedAt === "number"
  );
}

export function loadDone(date: string, mode: PlayMode): DayDone | null {
  const d = readJSON(doneKey(date, mode), isDayDone);
  return d && d.date === date && d.mode === mode ? d : null;
}

export function saveDone(date: string, mode: PlayMode, finishedAt = Date.now()): boolean {
  return writeJSON(doneKey(date, mode), { v: STORAGE_VERSION, date, mode, finishedAt });
}

/** "Keep colouring": the day is open again until finished once more. */
export function clearDone(date: string, mode: PlayMode): void {
  removeKey(doneKey(date, mode));
}

/** Today's drawing. */
export interface DayDrawing {
  v: number;
  date: string;
  strokes: Stroke[];
  /** Paint-bucket fills. */
  fills?: Fill[];
  /** Your own colours used today, after the day's palette in colour order. */
  extra?: string[];
}

export const drawingKey = (date: string) => `mandala:v${STORAGE_VERSION}:draw:${date}`;

export function isDayDrawing(v: unknown): v is DayDrawing {
  return (
    isRecord(v) &&
    v.v === STORAGE_VERSION &&
    typeof v.date === "string" &&
    Array.isArray(v.strokes) &&
    v.strokes.every(isStroke) &&
    (v.fills === undefined || (Array.isArray(v.fills) && v.fills.every(isFill))) &&
    (v.extra === undefined || (Array.isArray(v.extra) && v.extra.every(isOwnColour)))
  );
}

export interface Drawing {
  strokes: Stroke[];
  fills: Fill[];
  extra: string[];
}

export function loadDrawingDay(date: string): Drawing {
  const d = readJSON(drawingKey(date), isDayDrawing);
  if (!d || d.date !== date) return { strokes: [], fills: [], extra: [] };
  return { strokes: d.strokes, fills: d.fills ?? [], extra: d.extra ?? [] };
}

export function loadDrawing(date: string): Stroke[] {
  return loadDrawingDay(date).strokes;
}

export function saveDrawing(
  date: string,
  strokes: Stroke[],
  fills: Fill[] = [],
  extra: string[] = [],
): boolean {
  return writeJSON(drawingKey(date), {
    v: STORAGE_VERSION,
    date,
    strokes,
    ...(fills.length ? { fills } : {}),
    ...(extra.length ? { extra } : {}),
  });
}

/** Remember a picked colour for the palette on later days. */
export function rememberColour(colour: string, recent: (list: string[], c: string) => string[]) {
  const prefs = loadPreferences();
  savePreferences({ recent: recent(prefs?.recent ?? [], colour) });
}

/* ── The day's journey: draw (optional), then colour ───────────────────── */

export type Step = "draw" | "colour";

export interface DayFlow {
  v: number;
  date: string;
  step: Step;
  /** null until chosen for today. */
  draw: DrawStyle | null;
  colour: ColourStyle | null;
}

export const flowKey = (date: string) => `mandala:v${STORAGE_VERSION}:flow:${date}`;

export function isDayFlow(v: unknown): v is DayFlow {
  return (
    isRecord(v) &&
    v.v === STORAGE_VERSION &&
    typeof v.date === "string" &&
    (v.step === "draw" || v.step === "colour") &&
    (v.draw === null || DRAW_STYLES.includes(v.draw as DrawStyle)) &&
    (v.colour === null || COLOUR_STYLES.includes(v.colour as ColourStyle))
  );
}

/** Today's journey, or a fresh one that starts the way the person last played. */
export function loadFlow(date: string): DayFlow {
  const saved = readJSON(flowKey(date), isDayFlow);
  // Days saved before there were defaults may have no choice yet.
  if (saved && saved.date === date) {
    // Free drawing is gone: those days trace instead.
    const draw = saved.draw === "skip" ? "skip" : "trace";
    return { ...saved, draw, colour: saved.colour ?? "guided" };
  }
  const prefs = loadPreferences();
  // First time: trace the day's lines, then the day's colours.
  const draw = prefs?.draw === "skip" ? "skip" : "trace";
  return {
    v: STORAGE_VERSION,
    date,
    step: draw === "skip" ? "colour" : "draw",
    draw,
    colour: prefs?.colour ?? "guided",
  };
}

/** Whether anything was drawn today in this style (moving on without drawing is a skip). */
export function hasDrawing(date: string, style: DrawStyle | null): boolean {
  if (style === "trace") {
    const t = readJSON(traceKey(date), isDayTrace);
    if (!t) return false;
    try {
      return atob(t.inked)
        .split("")
        .some((c) => c.charCodeAt(0) !== 0);
    } catch {
      return false;
    }
  }
  if (style === "free") {
    const d = loadDrawingDay(date);
    return d.strokes.length > 0 || d.fills.length > 0;
  }
  return false;
}

export function saveFlow(flow: Omit<DayFlow, "v">): boolean {
  return writeJSON(flowKey(flow.date), { ...flow, v: STORAGE_VERSION });
}

/* ── Trace progress ────────────────────────────────────────────────────── */

export interface DayTrace {
  v: number;
  date: string;
  /** Trace model version: progress from another chunking is discarded. */
  model: number;
  /** Palette index of the ink. */
  ink: number;
  /** Inked chunks, as a base64 bitset. */
  inked: string;
}

export const traceKey = (date: string) => `mandala:v${STORAGE_VERSION}:trace:${date}`;

export function isDayTrace(v: unknown): v is DayTrace {
  return (
    isRecord(v) &&
    v.v === STORAGE_VERSION &&
    typeof v.date === "string" &&
    Number.isInteger(v.model) &&
    Number.isInteger(v.ink) &&
    (v.ink as number) >= 0 &&
    typeof v.inked === "string"
  );
}

export function loadTrace(date: string, model: number): DayTrace | null {
  const t = readJSON(traceKey(date), isDayTrace);
  return t && t.date === date && t.model === model ? t : null;
}

export function saveTrace(t: Omit<DayTrace, "v">): boolean {
  return writeJSON(traceKey(t.date), { ...t, v: STORAGE_VERSION });
}
