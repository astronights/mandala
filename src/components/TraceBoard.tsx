"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import {
  nearestSymmetry,
  SYMMETRY_OFF,
  symmetryOptions,
  VIEW_RADIUS,
  type Mandala,
} from "@/lib/mandala";
import { strokePath, type Point } from "@/lib/draw";
import {
  chunksPath,
  decodeInked,
  encodeInked,
  inkedList,
  newProgress,
  passPoint,
  TRACE_MODEL_VERSION,
  traceModelFor,
  traceShare,
} from "@/lib/trace";
import { loadPreferences, loadTrace, savePreferences, saveTrace } from "@/lib/storage/progress";
import { PlayTracker } from "@/lib/activity/tracker";
import { drawHint, screenToView } from "./DrawBoard";
import { MandalaSvg } from "./MandalaSvg";
import { SymmetryPicker } from "./SymmetryPicker";
import { ZoomPan } from "./ZoomPan";
import styles from "./ColouringBoard.module.css";

const FULL_SYMMETRY = 1000;
/** How close (on screen) a finger must pass for a line to count. */
const TOLERANCE_PX = 9;
/** Ignore the first few units of a stroke, so taps don't ink lines. */
const START_DEADZONE = 6;

/** The darkest of the day's colours: the default ink, it reads best on paper. */
export function defaultInk(m: Mandala): number {
  let best = 0;
  m.palette.colours.forEach((c, i) => {
    if (c.l < m.palette.colours[best].l) best = i;
  });
  return best;
}

interface Props {
  mandala: Mandala;
  persist?: boolean;
  track?: boolean;
  /** Move on to colouring. */
  onNext?: () => void;
  /** Converts a pointer position to view coordinates; injectable for tests. */
  toView?: (svg: SVGSVGElement, clientX: number, clientY: number) => Point | null;
  /** View units per screen pixel; injectable for tests. */
  unitsPerPx?: (svg: SVGSVGElement) => number;
}

function screenUnitsPerPx(svg: SVGSVGElement): number {
  const a = svg.getScreenCTM()?.a;
  return a ? 1 / a : 1;
}

/** Pause between finishing the trace and moving on to colouring. */
export const AUTO_NEXT_MS = 1800;

export function TraceBoard({
  mandala,
  persist = true,
  track = persist,
  onNext,
  toView = screenToView,
  unitsPerPx = screenUnitsPerPx,
}: Props) {
  const n = mandala.symmetry;
  const palette = mandala.palette.colours;
  const options = useMemo(() => symmetryOptions(n), [n]);
  const model = useMemo(() => traceModelFor(mandala), [mandala]);

  const progress = useRef(newProgress(model));
  // Inked chunks in the order they inked: each renders as its own small path.
  const [inked, setInked] = useState<number[]>([]);
  const [ink, setInk] = useState(() => defaultInk(mandala));
  const [lines, setLines] = useState(n);
  const [trail, setTrail] = useState<Point[] | null>(null);
  const [loaded, setLoaded] = useState(!persist);
  const stroke = useRef<{
    id: number;
    start: Point;
    last: Point;
    moved: boolean;
    pts: Point[];
  } | null>(null);
  const pointers = useRef(new Set<number>());
  const tracker = useRef<PlayTracker | null>(null);
  /** Already fully traced when opened: coming back to look shouldn't move on by itself. */
  const [startedDone, setStartedDone] = useState(false);

  useEffect(() => {
    if (!persist) return;
    const saved = loadTrace(mandala.date, TRACE_MODEL_VERSION);
    const restored = saved ? decodeInked(saved.inked, model.chunks.length) : [];
    progress.current = newProgress(model, restored);
    setInked(inkedList(progress.current));
    setStartedDone(restored.length >= model.chunks.length);
    if (saved && saved.ink < palette.length) setInk(saved.ink);
    const prefs = loadPreferences();
    setLines(nearestSymmetry(n, prefs ? prefs.symmetry : SYMMETRY_OFF));
    setLoaded(true);
  }, [persist, mandala.date, model, n, palette.length]);

  useEffect(() => {
    if (!persist || !loaded) return;
    saveTrace({
      date: mandala.date,
      model: TRACE_MODEL_VERSION,
      ink,
      inked: encodeInked(inked, model.chunks.length),
    });
  }, [persist, loaded, mandala.date, ink, inked, model.chunks.length]);

  useEffect(() => {
    if (!track) return;
    const t = new PlayTracker({ date: mandala.date, version: mandala.version, mode: "trace" });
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

  const share = inked.length / Math.max(1, model.chunks.length);
  const pct = Math.round(share * 100);
  const done = share >= 1;

  // Finishing the trace moves on to colouring after a short, calm pause.
  const moving = done && !!onNext && loaded && !startedDone;
  useEffect(() => {
    if (!moving) return;
    const t = setTimeout(() => onNext?.(), AUTO_NEXT_MS);
    return () => clearTimeout(t);
  }, [moving, onNext]);

  /** Pass along a segment, densified so a quick swipe doesn't skip lines. */
  const pass = (from: Point, to: Point, tolerance: number) => {
    const steps = Math.max(
      1,
      Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / (tolerance / 2)),
    );
    const newly: number[] = [];
    const dir: Point = [to[0] - from[0], to[1] - from[1]];
    for (let i = 1; i <= steps; i++) {
      const p: Point = [
        from[0] + ((to[0] - from[0]) * i) / steps,
        from[1] + ((to[1] - from[1]) * i) / steps,
      ];
      newly.push(...passPoint(model, progress.current, p, lines, tolerance, dir));
    }
    if (newly.length) setInked((prev) => [...prev, ...newly]);
  };

  const svgOf = (e: PointerEvent<Element>) => (e.currentTarget as SVGElement).ownerSVGElement!;

  const onPointerDown = (e: PointerEvent<SVGRectElement>) => {
    pointers.current.add(e.pointerId);
    if (pointers.current.size > 1) {
      // Pinching: stop tracing.
      stroke.current = null;
      setTrail(null);
      return;
    }
    const p = toView(svgOf(e), e.clientX, e.clientY);
    if (!p) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    stroke.current = { id: e.pointerId, start: p, last: p, moved: false, pts: [p] };
    setTrail([p]);
  };

  const onPointerMove = (e: PointerEvent<SVGRectElement>) => {
    const s = stroke.current;
    if (!s || s.id !== e.pointerId) return;
    const svg = svgOf(e);
    const p = toView(svg, e.clientX, e.clientY);
    if (!p) return;
    const tolerance = Math.max(4, TOLERANCE_PX * unitsPerPx(svg));
    if (!s.moved) {
      if (Math.hypot(p[0] - s.start[0], p[1] - s.start[1]) < START_DEADZONE) return;
      s.moved = true;
    }
    pass(s.last, p, tolerance);
    s.last = p;
    s.pts.push(p);
    setTrail([...s.pts]);
  };

  const endStroke = (e: PointerEvent<SVGRectElement>) => {
    pointers.current.delete(e.pointerId);
    if (stroke.current?.id !== e.pointerId) return;
    const moved = stroke.current.moved;
    stroke.current = null;
    setTrail(null);
    if (moved) {
      tracker.current?.interact({
        progress: traceShare(model, progress.current),
        symmetryLines: lines,
      });
    }
  };

  const chooseLines = (k: number) => {
    setLines(k);
    if (persist) savePreferences({ symmetry: k === n ? FULL_SYMMETRY : k });
  };

  const inkCss = palette[ink].css;

  return (
    <div className={styles.board}>
      <div className={styles.art}>
        <div className={`${styles.square} ${done ? styles.bloom : ""}`}>
          <ZoomPan radius={VIEW_RADIUS} oneFingerPan={false}>
            <MandalaSvg
              mandala={mandala}
              className={styles.svg}
              strokeWidth={1}
              nonScalingStroke
              faint
              title="Today's mandala. Follow its faint lines to trace it, pinch to zoom."
            >
              <g
                fill="none"
                stroke={inkCss}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                data-testid="inked"
              >
                {inked.map((c) => (
                  <path
                    key={c}
                    d={chunksPath(model, [c])}
                    vectorEffect="non-scaling-stroke"
                    data-chunk={c}
                  />
                ))}
              </g>
              {trail && trail.length > 1 && (
                <path
                  d={strokePath(trail)}
                  fill="none"
                  stroke="var(--ink)"
                  strokeOpacity={0.18}
                  strokeWidth={10}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              )}
              <rect
                x={-VIEW_RADIUS}
                y={-VIEW_RADIUS}
                width={2 * VIEW_RADIUS}
                height={2 * VIEW_RADIUS}
                fill="transparent"
                data-testid="trace-surface"
                style={{ cursor: "crosshair" }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endStroke}
                onPointerCancel={endStroke}
              />
            </MandalaSvg>
          </ZoomPan>
        </div>
      </div>

      <div className={styles.dock}>
        <div className={styles.traceProgress}>
          <div className={styles.traceHead}>
            <span aria-live="polite">
              {moving
                ? "Beautifully traced. On to colouring…"
                : done
                  ? "Beautifully traced"
                  : "Follow the faint lines"}
            </span>
            <span data-testid="trace-progress">{pct}% traced</span>
          </div>
          <div className={styles.traceBar} aria-hidden>
            <span style={{ width: `${pct}%`, background: inkCss }} />
          </div>
        </div>

        <div className={styles.palette} role="radiogroup" aria-label="Ink">
          {palette.map((c, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={ink === i}
              aria-label={`Ink ${i + 1}`}
              className={styles.swatch}
              style={{ background: c.css }}
              onClick={() => setInk(i)}
            />
          ))}
        </div>

        <SymmetryPicker
          options={options}
          value={lines}
          max={n}
          onChange={chooseLines}
          hint={drawHint}
        />

        {onNext && (
          <div className={styles.actions}>
            <span className={styles.progressNote}>You can come back to it any time</span>
            <button type="button" className={styles.doneButton} onClick={onNext}>
              Colour it →
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
