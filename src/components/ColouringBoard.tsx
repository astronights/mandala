"use client";

import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import {
  nearestSymmetry,
  SymmetryIndex,
  symmetryAxes,
  symmetryOptions,
  SYMMETRY_OFF,
  VIEW_RADIUS,
  type Mandala,
} from "@/lib/mandala";
import { colouringReducer, initialColouring, type Fills } from "@/lib/colouring";
import {
  guidedProgress,
  guidedTap,
  hintFill,
  nextColour,
  remainingByColour,
  targetColours,
} from "@/lib/guided";
import {
  loadDone,
  loadPreferences,
  loadProgress,
  saveDone,
  savePreferences,
  saveProgress,
} from "@/lib/storage/progress";
import { FinishPanel } from "./FinishPanel";
import { SymmetryPicker } from "./SymmetryPicker";
import { PlayTracker } from "@/lib/activity/tracker";
import { MandalaSvg } from "./MandalaSvg";
import { ZoomPan } from "./ZoomPan";
import controls from "./controls.module.css";
import styles from "./ColouringBoard.module.css";

const FULL_SYMMETRY = 1000; // stored preference meaning "as many lines as the day allows"
const GUIDE_MS = 1800;
const NUDGE_MS = 1200;
/** Pause between rings when the rest of a guided mandala is revealed. */
const REVEAL_STEP_MS = 160;

interface Props {
  mandala: Mandala;
  /** Disable persistence (tests, admin previews). */
  persist?: boolean;
  /** Report anonymous activity (defaults to `persist`). */
  track?: boolean;
  /** Reveal speed; tests pass 0. */
  revealStepMs?: number;
  /** Shown on top while colouring, e.g. the person's drawing. Taps pass through. */
  overlay?: ReactNode;
  /** Heading once finished. */
  finishTitle?: string;
  /** Fade the mandala's own lines, e.g. when your tracing draws them instead. */
  lineOpacity?: number;
  /** Offered once finished, e.g. sharing. */
  finishExtra?: ReactNode;
}

export { symmetryHint } from "./SymmetryPicker";

/** How far around a missed tap to look for a small glowing piece (CSS px). */
const NEAR_RINGS_PX = [6, 12, 18, 24];
/** Swipes are hit-tested every few pixels along the finger's path. */
const SWIPE_STEP_PX = 5;

export function ColouringBoard({
  mandala,
  persist = true,
  track = persist,
  revealStepMs = REVEAL_STEP_MS,
  overlay,
  finishTitle = "Today’s mandala is complete",
  lineOpacity,
  finishExtra,
}: Props) {
  // Colouring is guided: the day's colours, piece by piece.
  const mode = "guided";
  const n = mandala.symmetry;
  const paletteSize = mandala.palette.colours.length;
  const options = useMemo(() => symmetryOptions(n), [n]);
  const index = useMemo(() => new SymmetryIndex(mandala), [mandala]);
  const targets = useMemo(() => targetColours(mandala), [mandala]);
  const usedColours = useMemo(() => {
    const used = new Array<boolean>(mandala.palette.colours.length).fill(false);
    targets.forEach((t) => (used[t] = true));
    return used;
  }, [targets, mandala.palette.colours.length]);

  const [state, dispatch] = useReducer(colouringReducer, undefined, () => initialColouring());
  const [picked, setPicked] = useState<number | null>(0);
  const [lines, setLines] = useState(n);
  const [guidesVisible, setGuidesVisible] = useState(false);
  const [nudge, setNudge] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(!persist);
  const [done, setDone] = useState(false);
  const [justFinished, setJustFinished] = useState(false);
  const revealTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const guideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nudgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tracker = useRef<PlayTracker | null>(null);
  // Bumped by user actions only, so loading saved work isn't reported as play.
  const [interactions, setInteractions] = useState(0);
  const interacted = () => setInteractions((c) => c + 1);

  const remaining = useMemo(
    () => remainingByColour(targets, state.fills, paletteSize),
    [targets, state.fills, paletteSize],
  );
  // A finished colour hands over to the next one by itself.
  const colour = nextColour(remaining, picked);
  const share = guidedProgress(targets, state.fills);

  useEffect(() => {
    if (!track) return;
    const t = new PlayTracker({
      date: mandala.date,
      version: mandala.version,
      mode: "colour",
    });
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

  // Restore saved work and preferences for this day and mode.
  useEffect(() => {
    if (!persist) return;
    const saved = loadProgress(mandala.date, mode);
    const fills: Record<number, number> = {};
    for (const [k, v] of Object.entries(saved?.fills ?? {})) {
      const i = Number(k);
      if (i >= mandala.regions.length || v >= paletteSize) continue;
      // Guided canvases only ever hold each piece's intended colour.
      if (targets[i] !== v) continue;
      fills[i] = v;
    }
    dispatch({ type: "load", fills });
    const prefs = loadPreferences();
    // Saved work lives on the device, so it can only be read after mounting.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLines(nearestSymmetry(n, prefs ? prefs.symmetry : SYMMETRY_OFF));
    setDone(!!loadDone(mandala.date, mode));
    setLoaded(true);
  }, [persist, mandala, n, targets, paletteSize]);

  useEffect(() => {
    if (persist && loaded) {
      saveProgress(mandala.date, state.fills as Record<number, number>, mode);
    }
  }, [persist, loaded, mandala.date, state.fills]);

  useEffect(() => {
    if (interactions === 0) return;
    tracker.current?.interact({ progress: share, symmetryLines: lines });
    // Only user actions should report; progress and lines are read at that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactions]);

  useEffect(
    () => () => {
      if (guideTimer.current) clearTimeout(guideTimer.current);
      if (nudgeTimer.current) clearTimeout(nudgeTimer.current);
      revealTimers.current.forEach(clearTimeout);
    },
    [],
  );

  /** Ring of each piece, centre = 0, for the outward reveal. */
  const ringOf = useMemo(() => {
    const byGroup = new Map(mandala.groups.map((g) => [g.id, g.ring]));
    return mandala.regions.map((r) => byGroup.get(r.group) ?? 0);
  }, [mandala]);

  const finish = () => {
    if (done) return;
    // Report what was actually coloured, before any reveal.
    tracker.current?.interact({ progress: share, symmetryLines: lines, completed: true });
    if (persist) saveDone(mandala.date, mode);
    setDone(true);
    setJustFinished(true);
    if (share >= 1) return;

    // Let the rest of the day's design bloom outward, ring by ring.
    const base = { ...(state.fills as Record<number, number>) };
    const maxRing = Math.max(...ringOf);
    for (let ring = 0; ring <= maxRing; ring++) {
      revealTimers.current.push(
        setTimeout(() => {
          const fills = { ...base };
          ringOf.forEach((r, i) => {
            if (r <= ring) fills[i] = targets[i];
          });
          dispatch({ type: "load", fills });
        }, ring * revealStepMs),
      );
    }
  };

  // Colouring every piece finishes the day by itself.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (loaded && !done && interactions > 0 && share >= 1) finish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [share, loaded, done, interactions]);

  const chooseLines = (k: number) => {
    setLines(k);
    interacted();
    if (persist) savePreferences({ symmetry: k === n ? FULL_SYMMETRY : k });
    setGuidesVisible(k > SYMMETRY_OFF);
    if (guideTimer.current) clearTimeout(guideTimer.current);
    guideTimer.current = setTimeout(() => setGuidesVisible(false), GUIDE_MS);
  };

  // Pieces under a point on screen, for swipes and forgiving taps.
  const square = useRef<HTMLDivElement>(null);
  const pieceAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint?.(x, y)?.closest?.("[data-index]");
    if (!el || !square.current?.contains(el)) return null;
    return Number(el.getAttribute("data-index"));
  };
  /** The nearest piece within a fingertip of (x, y) that `ok` accepts. */
  const nearbyPiece = (x: number, y: number, ok: (i: number) => boolean): number | null => {
    for (const r of NEAR_RINGS_PX) {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * 2 * Math.PI;
        const i = pieceAt(x + r * Math.cos(a), y + r * Math.sin(a));
        if (i !== null && ok(i)) return i;
      }
    }
    return null;
  };

  /** Pieces a tap or swipe over `i` colours, given the fills so far ([] if none). */
  const piecesFor = (i: number, fills: Fills): number[] => {
    const orbit = index.orbit(i, lines);
    if (colour === null) return [];
    const tap = guidedTap(i, orbit, targets, colour, fills);
    return tap.kind === "fill" ? tap.indices : [];
  };

  const onRegionTap = (i: number | null, at: { x: number; y: number }) => {
    if (done) return;
    let indices = i === null ? [] : piecesFor(i, state.fills);
    if (!indices.length && colour !== null) {
      // Forgiving taps: a near miss on a small glowing piece still colours it.
      const near = nearbyPiece(
        at.x,
        at.y,
        (j) => targets[j] === colour && state.fills[j] !== colour,
      );
      if (near !== null) indices = piecesFor(near, state.fills);
    }
    if (indices.length) {
      dispatch({ type: "paint", indices, colour });
      setInteractions((c) => c + 1);
      return;
    }
    if (colour !== null && i !== null) {
      const tap = guidedTap(i, index.orbit(i, lines), targets, colour, state.fills);
      if (tap.kind === "wrong") {
        // Gently point at the colour this piece wants.
        setNudge(tap.wants);
        if (nudgeTimer.current) clearTimeout(nudgeTimer.current);
        nudgeTimer.current = setTimeout(() => setNudge(null), NUDGE_MS);
      }
    }
  };

  // Swipe to colour: every piece the finger passes is coloured as if tapped
  // (only the ones that want this colour). One swipe is one
  // undo step.
  const fillsNow = useRef(state.fills);
  useEffect(() => {
    fillsNow.current = state.fills;
  }, [state.fills]);
  const swipe = useRef<{
    seen: Set<number>;
    painted: boolean;
    local: Record<number, number | null>;
    last: { x: number; y: number } | null;
  }>({ seen: new Set(), painted: false, local: {}, last: null });

  const swipeOver = (i: number) => {
    const sw = swipe.current;
    if (sw.seen.has(i)) return;
    sw.seen.add(i);
    const fills = { ...fillsNow.current } as Record<number, number | null>;
    for (const [k, v] of Object.entries(sw.local)) fills[Number(k)] = v;
    const indices = piecesFor(i, fills as Fills);
    if (!indices.length) return;
    for (const j of indices) sw.local[j] = colour;
    dispatch({ type: "paint", indices, colour, merge: sw.painted });
    sw.painted = true;
    setInteractions((c) => c + 1);
  };

  const onSwipe = (phase: "move" | "end" | "cancel", points: { x: number; y: number }[]) => {
    if (phase !== "move") {
      swipe.current = { seen: new Set(), painted: false, local: {}, last: null };
      return;
    }
    if (done) return;
    const sw = swipe.current;
    for (const p of points) {
      // Sample along the path so a quick swipe doesn't skip small pieces.
      const from = sw.last ?? p;
      const steps = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) / SWIPE_STEP_PX));
      for (let s = sw.last ? 1 : 0; s <= steps; s++) {
        const t = s / steps;
        const i = pieceAt(from.x + (p.x - from.x) * t, from.y + (p.y - from.y) * t);
        if (i !== null) swipeOver(i);
      }
      sw.last = p;
    }
  };

  const regionFills = useMemo(() => {
    const out: Record<number, string> = {};
    const css = mandala.palette.colours;
    if (colour !== null) {
      const tint = hintFill(css[colour].css);
      targets.forEach((t, i) => {
        if (t === colour) out[i] = tint;
      });
    }
    for (const [k, v] of Object.entries(state.fills as Fills)) out[Number(k)] = css[v].css;
    return out;
  }, [state.fills, mandala.palette.colours, colour, targets]);

  const pct = Math.round(share * 100);

  return (
    <div className={styles.board}>
      <div className={styles.art}>
        <div ref={square} className={`${styles.square} ${justFinished ? styles.bloom : ""}`}>
          <ZoomPan radius={VIEW_RADIUS} onSwipe={onSwipe}>
            <MandalaSvg
              mandala={mandala}
              regionFills={regionFills}
              onRegionTap={onRegionTap}
              guides={symmetryAxes(lines)}
              guidesVisible={guidesVisible}
              className={styles.svg}
              strokeWidth={1}
              nonScalingStroke
              lineOpacity={lineOpacity}
              title="Today's mandala. Tap or swipe across pieces to colour them, pinch to zoom."
            >
              {overlay && (
                <g pointerEvents="none" data-testid="drawing-layer">
                  {overlay}
                </g>
              )}
            </MandalaSvg>
          </ZoomPan>
        </div>
      </div>

      {done ? (
        <div className={styles.dock}>
          <FinishPanel title={finishTitle}>{finishExtra}</FinishPanel>
        </div>
      ) : (
        <div className={styles.dock}>
          <div className={styles.palette} role="radiogroup" aria-label="Colour">
            {mandala.palette.colours.map((c, i) => {
              // Only the colours today's design actually uses.
              if (!usedColours[i]) return null;
              const done = remaining[i] === 0;
              return (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={colour === i}
                  aria-label={`Colour ${i + 1}${done ? ", done" : ""}`}
                  aria-disabled={done || undefined}
                  className={`${styles.swatch} ${done ? styles.done : ""} ${nudge === i ? styles.nudge : ""}`}
                  style={{ background: c.css }}
                  onClick={() => !done && setPicked(i)}
                >
                  {done && (
                    <svg viewBox="0 0 24 24" aria-hidden className={styles.tick}>
                      <path d="M6 12.5l4 4 8-9" />
                    </svg>
                  )}
                </button>
              );
            })}
          </div>
          <p className={styles.nudgeText} aria-live="polite">
            {nudge !== null ? `That piece wants colour ${nudge + 1}` : ""}
          </p>

          <SymmetryPicker options={options} value={lines} max={n} onChange={chooseLines} />

          <div className={styles.actions}>
            <button
              type="button"
              className={controls.textButton}
              disabled={state.past.length === 0}
              onClick={() => {
                dispatch({ type: "undo" });
                interacted();
              }}
            >
              Undo
            </button>
            <button
              type="button"
              className={controls.textButton}
              disabled={Object.keys(state.fills).length === 0}
              onClick={() => {
                dispatch({ type: "clear" });
                interacted();
              }}
            >
              Clear
            </button>
            <span className={styles.progress} data-testid="progress">
              {pct}%
            </span>
            {Object.keys(state.fills).length > 0 && (
              <button type="button" className={styles.doneButton} onClick={finish}>
                I’m done
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
