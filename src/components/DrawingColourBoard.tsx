"use client";

import { useEffect, useMemo, useReducer, useRef, useState, type PointerEvent } from "react";
import {
  nearestSymmetry,
  symmetryOptions,
  SYMMETRY_OFF,
  VIEW_RADIUS,
  type Mandala,
} from "@/lib/mandala";
import {
  BRUSH_WIDTH,
  decodePoints,
  drawReducer,
  fillSeed,
  initialDraw,
  makeFill,
  strokePath,
  type Point,
  type Stroke,
} from "@/lib/draw";
import { shapeAt, shapeMap, shapesFilledFrom } from "@/lib/fill";
import { addRecent, MAX_RECENT } from "@/lib/colours";
import {
  clearDone,
  loadDone,
  loadDrawingDay,
  loadPreferences,
  rememberColour,
  saveDone,
  saveDrawing,
  savePreferences,
} from "@/lib/storage/progress";
import { PlayTracker } from "@/lib/activity/tracker";
import { screenToView, StrokeCopies } from "./DrawBoard";
import { FillImage } from "./FillImage";
import { FinishPanel } from "./FinishPanel";
import { MandalaSvg } from "./MandalaSvg";
import { OwnColourSheet, OwnColourSwatches } from "./OwnColour";
import { SymmetryPicker, symmetryHint } from "./SymmetryPicker";
import { ZoomPan } from "./ZoomPan";
import controls from "./controls.module.css";
import styles from "./ColouringBoard.module.css";

/**
 * Colouring your own drawing: after drawing freely, the shapes you closed
 * are what you colour. Tap inside one (or swipe across several) and it
 * fills, mirrored by the lines of symmetry. The day's mandala stays a faint
 * stencil underneath. Fills are saved with the drawing.
 */

const FULL_SYMMETRY = 1000;
/** A tap is a press that moved less than this (view units). */
const TAP_SLOP = 8;
/** Swipes are checked every few view units along the finger's path. */
const SWIPE_STEP = 4;

interface Props {
  mandala: Mandala;
  persist?: boolean;
  track?: boolean;
  toView?: (svg: SVGSVGElement, clientX: number, clientY: number) => Point | null;
  finishTitle?: string;
  /** No closed shapes to colour: go back to drawing. */
  onBackToDrawing?: () => void;
  /** No closed shapes to colour: colour the day's mandala instead. */
  onColourMandala?: () => void;
}

export function DrawingColourBoard({
  mandala,
  persist = true,
  track = persist,
  toView = screenToView,
  finishTitle = "Today’s mandala is complete",
  onBackToDrawing,
  onColourMandala,
}: Props) {
  const n = mandala.symmetry;
  const palette = mandala.palette.colours;
  const options = useMemo(() => symmetryOptions(n), [n]);

  const [state, dispatch] = useReducer(drawReducer, undefined, () => initialDraw());
  const [colour, setColour] = useState(0);
  const [extra, setExtra] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [lines, setLines] = useState(SYMMETRY_OFF);
  const [loaded, setLoaded] = useState(!persist);
  const [done, setDone] = useState(false);
  const [justFinished, setJustFinished] = useState(false);
  const tracker = useRef<PlayTracker | null>(null);

  useEffect(() => {
    if (!persist) return;
    const saved = loadDrawingDay(mandala.date);
    const known = palette.length + saved.extra.length;
    dispatch({
      type: "load",
      strokes: saved.strokes.filter((s) => s.c < known),
      fills: saved.fills.filter((f) => f.c < known),
    });
    // Saved work lives on the device, so it can only be read after mounting.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setExtra(saved.extra);
    const prefs = loadPreferences();
    setRecent(prefs?.recent ?? []);
    setLines(nearestSymmetry(n, prefs ? prefs.symmetry : SYMMETRY_OFF));
    setDone(!!loadDone(mandala.date, "draw"));
    setLoaded(true);
  }, [persist, mandala.date, n, palette.length]);

  useEffect(() => {
    if (persist && loaded) saveDrawing(mandala.date, state.strokes, state.fills, extra);
  }, [persist, loaded, mandala.date, state.strokes, state.fills, extra]);

  useEffect(() => {
    if (!track) return;
    const t = new PlayTracker({ date: mandala.date, version: mandala.version, mode: "draw" });
    tracker.current = t;
    const hide = () => {
      if (document.visibilityState === "hidden") t.flush({ beacon: true });
    };
    const leave = () => t.flush({ beacon: true });
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", leave);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", leave);
      t.dispose();
      tracker.current = null;
    };
  }, [track, mandala.date, mandala.version]);

  const colours = useMemo(() => [...palette.map((c) => c.css), ...extra], [palette, extra]);
  const shapes = useMemo(() => shapeMap(state.strokes), [state.strokes]);
  const paths = useMemo(
    () => state.strokes.map((s: Stroke) => ({ d: strokePath(decodePoints(s.p)), s })),
    [state.strokes],
  );

  /** Which colour each shape has now (later fills win), to skip repainting. */
  const shapeColour = useMemo(() => {
    const out = new Map<number, number>();
    for (const f of state.fills) {
      for (const id of shapesFilledFrom(shapes, fillSeed(f), f.k)) out.set(id, f.c);
    }
    return out;
  }, [state.fills, shapes]);

  const chooseOwn = (css: string) => {
    let i = extra.indexOf(css);
    if (i < 0) {
      setExtra([...extra, css]);
      i = extra.length;
    }
    setColour(palette.length + i);
    setRecent((r) => addRecent(r, css));
    if (persist) rememberColour(css, addRecent);
  };
  const ownShown = [...extra, ...recent.filter((c) => !extra.includes(c))].slice(
    0,
    Math.max(extra.length, MAX_RECENT),
  );

  const report = (completed = false) =>
    tracker.current?.interact({ progress: completed ? 1 : 0, symmetryLines: lines, completed });

  // One finger taps or swipes; ZoomPan handles two-finger zoom. A swipe is
  // one undo step; a second finger drops it.
  const pointers = useRef(new Set<number>());
  const gesture = useRef<{
    id: number;
    start: Point;
    last: Point;
    swiping: boolean;
    seen: Set<number>;
    painted: Map<number, number>;
    steps: number;
  } | null>(null);
  const svgOf = (e: PointerEvent<Element>) => (e.currentTarget as SVGElement).ownerSVGElement!;

  /** Fill the shape at p (and its mirrored copies), unless it's already this colour. */
  const fillAt = (p: Point, merge: boolean, painted?: Map<number, number>): boolean => {
    const id = shapeAt(shapes, p);
    if (!id) return false;
    const ids = shapesFilledFrom(shapes, p, lines);
    const now = (i: number) => painted?.get(i) ?? shapeColour.get(i);
    if (ids.every((i) => now(i) === colour)) return false;
    dispatch({ type: "fill", fill: makeFill(p, colour, lines, state.strokes.length), merge });
    for (const i of ids) painted?.set(i, colour);
    report();
    return true;
  };

  const onPointerDown = (e: PointerEvent<SVGRectElement>) => {
    pointers.current.add(e.pointerId);
    if (done) return;
    if (pointers.current.size > 1) {
      gesture.current = null;
      return;
    }
    const p = toView(svgOf(e), e.clientX, e.clientY);
    if (!p) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    gesture.current = {
      id: e.pointerId,
      start: p,
      last: p,
      swiping: false,
      seen: new Set(),
      painted: new Map(),
      steps: 0,
    };
  };

  const swipeTo = (p: Point) => {
    const g = gesture.current!;
    const from = g.last;
    const steps = Math.max(1, Math.ceil(Math.hypot(p[0] - from[0], p[1] - from[1]) / SWIPE_STEP));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const q: Point = [from[0] + (p[0] - from[0]) * t, from[1] + (p[1] - from[1]) * t];
      const id = shapeAt(shapes, q);
      if (!id || g.seen.has(id)) continue;
      g.seen.add(id);
      if (fillAt(q, g.steps > 0, g.painted)) g.steps++;
    }
    g.last = p;
  };

  const onPointerMove = (e: PointerEvent<SVGRectElement>) => {
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    const p = toView(svgOf(e), e.clientX, e.clientY);
    if (!p) return;
    if (!g.swiping) {
      if (Math.hypot(p[0] - g.start[0], p[1] - g.start[1]) < TAP_SLOP) return;
      g.swiping = true;
      g.last = g.start;
      const id = shapeAt(shapes, g.start);
      if (id) {
        g.seen.add(id);
        if (fillAt(g.start, false, g.painted)) g.steps++;
      }
    }
    swipeTo(p);
  };

  const onPointerUp = (e: PointerEvent<SVGRectElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (!g || g.id !== e.pointerId) return;
    gesture.current = null;
    if (!g.swiping) fillAt(g.start, false);
  };

  const onPointerCancel = (e: PointerEvent<SVGRectElement>) => {
    pointers.current.delete(e.pointerId);
    if (gesture.current?.id === e.pointerId) gesture.current = null;
  };

  const chooseLines = (k: number) => {
    setLines(k);
    if (persist) savePreferences({ symmetry: k === n ? FULL_SYMMETRY : k });
  };

  const finish = () => {
    report(true);
    if (persist) saveDone(mandala.date, "draw");
    setDone(true);
    setJustFinished(true);
  };

  const keepColouring = () => {
    clearDone(mandala.date, "draw");
    setDone(false);
    setJustFinished(false);
  };

  const nothingToColour = loaded && shapes.count === 0;

  return (
    <div className={styles.board}>
      <div className={styles.art}>
        <div className={`${styles.square} ${justFinished ? styles.bloom : ""}`}>
          <ZoomPan radius={VIEW_RADIUS} oneFingerPan={false}>
            <MandalaSvg
              mandala={mandala}
              className={styles.svg}
              strokeWidth={1}
              nonScalingStroke
              faint
              title="Your drawing. Tap or swipe across the shapes you closed to colour them, pinch to zoom."
            >
              <FillImage fills={state.fills} strokes={state.strokes} colours={colours} />
              <g
                fill="none"
                strokeWidth={BRUSH_WIDTH}
                strokeLinecap="round"
                strokeLinejoin="round"
                data-testid="strokes"
              >
                {paths.map(({ d, s }, i) => (
                  <StrokeCopies key={i} d={d} k={s.k} colour={colours[s.c]} />
                ))}
              </g>
              {!done && !nothingToColour && (
                <rect
                  x={-VIEW_RADIUS}
                  y={-VIEW_RADIUS}
                  width={2 * VIEW_RADIUS}
                  height={2 * VIEW_RADIUS}
                  fill="transparent"
                  data-testid="colour-drawing-surface"
                  style={{ cursor: "cell" }}
                  onPointerDown={onPointerDown}
                  onPointerMove={onPointerMove}
                  onPointerUp={onPointerUp}
                  onPointerCancel={onPointerCancel}
                />
              )}
            </MandalaSvg>
          </ZoomPan>
        </div>
      </div>

      <div className={styles.dock}>
        {done ? (
          <FinishPanel title={finishTitle} actionLabel="Keep colouring" onAction={keepColouring} />
        ) : nothingToColour ? (
          <div className={styles.emptyDrawing} role="status">
            <p>Your drawing has no closed shapes to colour yet.</p>
            <div className={styles.emptyActions}>
              {onBackToDrawing && (
                <button type="button" className={styles.doneButton} onClick={onBackToDrawing}>
                  ← Back to drawing
                </button>
              )}
              {onColourMandala && (
                <button type="button" className={controls.textButton} onClick={onColourMandala}>
                  Colour today’s mandala instead
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            <p className={styles.nudgeText}>Tap or swipe across the shapes you drew</p>
            <div
              className={`${styles.palette} ${styles.scrolling}`}
              role="radiogroup"
              aria-label="Colour"
            >
              {palette.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={colour === i}
                  aria-label={`Colour ${i + 1}`}
                  className={styles.swatch}
                  style={{ background: c.css }}
                  onClick={() => setColour(i)}
                />
              ))}
              <OwnColourSwatches
                colours={ownShown}
                selected={colour >= palette.length ? extra[colour - palette.length] : null}
                onSelect={chooseOwn}
                onAdd={() => setPicking(true)}
                swatchClass={styles.swatch}
              />
            </div>

            <SymmetryPicker
              options={options}
              value={lines}
              max={n}
              onChange={chooseLines}
              hint={symmetryHint}
            />

            <div className={styles.actions}>
              <button
                type="button"
                className={controls.textButton}
                disabled={state.past.length === 0}
                onClick={() => dispatch({ type: "undo" })}
              >
                Undo
              </button>
              <button
                type="button"
                className={controls.textButton}
                disabled={state.fills.length === 0}
                onClick={() => dispatch({ type: "clearFills" })}
              >
                Clear
              </button>
              <span className={styles.progress} data-testid="shape-count">
                {shapeColour.size} of {shapes.count} shape{shapes.count === 1 ? "" : "s"}
              </span>
              {state.fills.length > 0 && (
                <button type="button" className={styles.doneButton} onClick={finish}>
                  I’m done
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {picking && (
        <OwnColourSheet
          onClose={() => setPicking(false)}
          onPick={(css) => {
            chooseOwn(css);
            setPicking(false);
          }}
        />
      )}
    </div>
  );
}
