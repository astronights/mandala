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
  initialDraw,
  makeFill,
  makeStroke,
  strokePath,
  symmetryTransforms,
  type Point,
  type Stroke,
} from "@/lib/draw";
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
import { FinishPanel } from "./FinishPanel";
import { FillImage } from "./FillImage";
import { OwnColourSheet, OwnColourSwatches } from "./OwnColour";
import { addRecent, MAX_RECENT } from "@/lib/colours";
import { checkFill } from "@/lib/fill";
import { MandalaSvg } from "./MandalaSvg";
import { SymmetryPicker } from "./SymmetryPicker";
import { ZoomPan } from "./ZoomPan";
import controls from "./controls.module.css";
import styles from "./ColouringBoard.module.css";

const FULL_SYMMETRY = 1000;
const MIN_SAMPLE_DISTANCE = 1.2; // view units between recorded points

export function drawHint(k: number, n: number): string {
  if (k === SYMMETRY_OFF) return "Just this stroke";
  if (k === n) return "Mirrored all round";
  return `${k} mirror line${k === 1 ? "" : "s"}`;
}

interface Props {
  mandala: Mandala;
  persist?: boolean;
  track?: boolean;
  /** Converts a pointer position to view coordinates; injectable for tests. */
  toView?: (svg: SVGSVGElement, clientX: number, clientY: number) => Point | null;
  /** Part of the day's journey: move on to colouring instead of finishing here. */
  onNext?: () => void;
}

export function screenToView(svg: SVGSVGElement, clientX: number, clientY: number): Point | null {
  const ctm = svg.getScreenCTM();
  if (!ctm) return null;
  const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
  return [p.x, p.y];
}

/** One stroke, shown in every symmetric copy. */
export function StrokeCopies({ d, k, colour }: { d: string; k: number; colour: string }) {
  return (
    <g stroke={colour}>
      {symmetryTransforms(k).map((t, i) => (
        <path key={i} d={d} transform={t || undefined} />
      ))}
    </g>
  );
}

export function DrawBoard({
  mandala,
  persist = true,
  track = persist,
  toView = screenToView,
  onNext,
}: Props) {
  const n = mandala.symmetry;
  const palette = mandala.palette.colours;
  const options = useMemo(() => symmetryOptions(n), [n]);

  const [state, dispatch] = useReducer(drawReducer, undefined, () => initialDraw());
  const [colour, setColour] = useState(0);
  const [tool, setTool] = useState<"brush" | "fill">("brush");
  const [fillNote, setFillNote] = useState<string | null>(null);
  // Your own colours used today (colour indices after the palette), recent ones, the picker.
  const [extra, setExtra] = useState<string[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const tap = useRef<{ id: number; start: Point } | null>(null);
  const [lines, setLines] = useState(n);
  const [current, setCurrent] = useState<Point[] | null>(null);
  const [loaded, setLoaded] = useState(!persist);
  const [done, setDone] = useState(false);
  const [justFinished, setJustFinished] = useState(false);
  const pointers = useRef(new Set<number>());
  const drawing = useRef<{ id: number; points: Point[] } | null>(null);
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
    setLines(nearestSymmetry(n, prefs ? prefs.symmetry : FULL_SYMMETRY));
    setDone(!!loadDone(mandala.date, "draw"));
    setLoaded(true);
  }, [persist, mandala.date, n, palette.length]);

  useEffect(() => {
    if (persist && loaded) saveDrawing(mandala.date, state.strokes, state.fills, extra);
  }, [persist, loaded, mandala.date, state.strokes, state.fills, extra]);

  const colours = useMemo(() => [...palette.map((c) => c.css), ...extra], [palette, extra]);

  /** Choose one of your own colours, adding it to today's colours if it's new. */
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

  const report = (completed = false) =>
    tracker.current?.interact({ progress: completed ? 1 : 0, symmetryLines: lines, completed });

  const svgOf = (e: PointerEvent<Element>) => (e.currentTarget as SVGElement).ownerSVGElement!;

  const onPointerDown = (e: PointerEvent<SVGRectElement>) => {
    pointers.current.add(e.pointerId);
    if (done) return;
    if (pointers.current.size > 1) {
      // A second finger means pinch: drop the stroke (or fill) in progress.
      drawing.current = null;
      tap.current = null;
      setCurrent(null);
      return;
    }
    const p = toView(svgOf(e), e.clientX, e.clientY);
    if (!p) return;
    if (tool === "fill") {
      // Fill on release, so the start of a pinch never fills.
      tap.current = { id: e.pointerId, start: p };
      return;
    }
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drawing.current = { id: e.pointerId, points: [p] };
    setCurrent([p]);
  };

  const onPointerMove = (e: PointerEvent<SVGRectElement>) => {
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    const p = toView(svgOf(e), e.clientX, e.clientY);
    if (!p) return;
    const last = d.points[d.points.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < MIN_SAMPLE_DISTANCE) return;
    d.points.push(p);
    setCurrent([...d.points]);
  };

  const onPointerUp = (e: PointerEvent<SVGRectElement>) => {
    pointers.current.delete(e.pointerId);
    const t = tap.current;
    if (t && t.id === e.pointerId) {
      tap.current = null;
      const p = toView(svgOf(e), e.clientX, e.clientY);
      if (p && Math.hypot(p[0] - t.start[0], p[1] - t.start[1]) < 8) {
        const check = checkFill(t.start, state.strokes);
        if (check === "ok") {
          dispatch({ type: "fill", fill: makeFill(t.start, colour, lines, state.strokes.length) });
          setFillNote(null);
          report();
        } else if (check === "open") {
          setFillNote("That shape isn’t closed yet: join its lines first");
        }
      }
      return;
    }
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    drawing.current = null;
    setCurrent(null);
    dispatch({ type: "add", stroke: makeStroke(d.points, colour, lines) });
    report();
  };

  const onPointerCancel = (e: PointerEvent<SVGRectElement>) => {
    pointers.current.delete(e.pointerId);
    if (tap.current?.id === e.pointerId) tap.current = null;
    if (drawing.current?.id === e.pointerId) {
      drawing.current = null;
      setCurrent(null);
    }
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

  const keepDrawing = () => {
    clearDone(mandala.date, "draw");
    setDone(false);
    setJustFinished(false);
  };

  const paths = useMemo(
    () => state.strokes.map((s: Stroke) => ({ d: strokePath(decodePoints(s.p)), s })),
    [state.strokes],
  );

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
              title="Today's mandala. Draw with one finger, pinch to zoom."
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
                {current && (
                  <StrokeCopies d={strokePath(current)} k={lines} colour={colours[colour]} />
                )}
              </g>
              {!done && (
                <rect
                  x={-VIEW_RADIUS}
                  y={-VIEW_RADIUS}
                  width={2 * VIEW_RADIUS}
                  height={2 * VIEW_RADIUS}
                  fill="transparent"
                  data-testid="draw-surface"
                  style={{ cursor: tool === "fill" ? "cell" : "crosshair" }}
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
          <FinishPanel
            title="Today’s drawing is complete"
            actionLabel="Keep drawing"
            onAction={keepDrawing}
          />
        ) : (
          <>
            <p className={styles.nudgeText} aria-live="polite">
              {tool === "fill" ? (fillNote ?? "Tap inside a shape you drew to fill it") : ""}
            </p>
            <div className={styles.toolRow}>
              <div className={styles.tools} role="group" aria-label="Tool">
                <button
                  type="button"
                  aria-pressed={tool === "brush"}
                  aria-label="Brush"
                  className={styles.tool}
                  onClick={() => setTool("brush")}
                >
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d="M4 20c2 0 4-1 4-3s-2-3-2-3l9-9 3 3-9 9" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-pressed={tool === "fill"}
                  aria-label="Fill"
                  className={styles.tool}
                  onClick={() => setTool("fill")}
                >
                  <svg viewBox="0 0 24 24" aria-hidden>
                    <path d="M5 11l7-7 7 7-7 7-7-7zM20 15c0 1.5-1 2.5-1 2.5s-1-1-1-2.5 1-2.5 1-2.5 1 1 1 2.5z" />
                  </svg>
                </button>
              </div>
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
            </div>

            <SymmetryPicker
              options={options}
              value={lines}
              max={n}
              onChange={chooseLines}
              hint={drawHint}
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
                disabled={state.strokes.length === 0 && state.fills.length === 0}
                onClick={() => dispatch({ type: "clear" })}
              >
                Clear
              </button>
              <span className={styles.progress} data-testid="stroke-count">
                {state.strokes.length} stroke{state.strokes.length === 1 ? "" : "s"}
              </span>
              {onNext ? (
                <button type="button" className={styles.doneButton} onClick={onNext}>
                  Colour it →
                </button>
              ) : (
                state.strokes.length > 0 && (
                  <button type="button" className={styles.doneButton} onClick={finish}>
                    I’m done
                  </button>
                )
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
