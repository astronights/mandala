"use client";

import { useEffect, useMemo, useState } from "react";
import { mandalaNumber, type Mandala } from "@/lib/mandala";
import { BRUSH_WIDTH, decodePoints, strokePath } from "@/lib/draw";
import { chunksPath, decodeInked, TRACE_MODEL_VERSION, traceModelFor } from "@/lib/trace";
import {
  hasDrawing,
  loadDrawingDay,
  loadFlow,
  loadTrace,
  savePreferences,
  saveFlow,
  type ColourStyle,
  type DayFlow,
  type DrawStyle,
  type Step,
} from "@/lib/storage/progress";
import { ColouringBoard } from "./ColouringBoard";
import { DrawBoard, StrokeCopies } from "./DrawBoard";
import { DrawingColourBoard } from "./DrawingColourBoard";
import { FillImage } from "./FillImage";
import { TraceBoard } from "./TraceBoard";
import styles from "./Journey.module.css";

/**
 * The day's journey: draw the mandala (trace it, draw freely, or skip),
 * then colour it (the day's colours, or your own). It starts as Trace, then
 * the day's colours; a toggle in the steps bar switches either, and choices
 * are remembered, so tomorrow starts the way today went. After drawing
 * freely, colouring fills the shapes you drew instead of the mandala's.
 */

/** How strongly bucket fills show over the colouring. */
export const FILL_OPACITY_WHILE_COLOURING = 0.45;

/** Your drawing, shown on top while you colour. */
export function DrawingLayer({ mandala, style }: { mandala: Mandala; style: DrawStyle | null }) {
  const palette = mandala.palette.colours;
  const content = useMemo(() => {
    if (style === "trace") {
      const saved = loadTrace(mandala.date, TRACE_MODEL_VERSION);
      if (!saved) return null;
      const model = traceModelFor(mandala);
      const d = chunksPath(model, decodeInked(saved.inked, model.chunks.length));
      return d
        ? { kind: "trace" as const, d, ink: palette[saved.ink]?.css ?? palette[0].css }
        : null;
    }
    if (style === "free") {
      const saved = loadDrawingDay(mandala.date);
      const colours = [...palette.map((c) => c.css), ...saved.extra];
      const strokes = saved.strokes.filter((s) => s.c < colours.length);
      const fills = saved.fills.filter((f) => f.c < colours.length);
      return strokes.length || fills.length
        ? { kind: "free" as const, strokes, fills, colours }
        : null;
    }
    return null;
  }, [mandala, style, palette]);

  if (!content) return null;
  if (content.kind === "trace") {
    return (
      <path
        d={content.d}
        fill="none"
        stroke={content.ink}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    );
  }
  return (
    <>
      {/* See-through, so the colouring underneath shows inside your filled shapes. */}
      <g opacity={FILL_OPACITY_WHILE_COLOURING} data-testid="fills-layer">
        <FillImage fills={content.fills} strokes={content.strokes} colours={content.colours} />
      </g>
      <g fill="none" strokeWidth={BRUSH_WIDTH} strokeLinecap="round" strokeLinejoin="round">
        {content.strokes.map((s, i) => (
          <StrokeCopies
            key={i}
            d={strokePath(decodePoints(s.p))}
            k={s.k}
            colour={content.colours[s.c]}
          />
        ))}
      </g>
    </>
  );
}

function Toggle<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: [T, string][];
  value: T | null;
  onChange: (v: T) => void;
}) {
  return (
    <div className={styles.toggle} role="group" aria-label={label}>
      {options.map(([v, name]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          className={styles.toggleOption}
          onClick={() => value !== v && onChange(v)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

function Steps({
  flow,
  onGo,
  onDraw,
  onColour,
  ownDrawing,
}: {
  flow: DayFlow;
  onGo: (s: Step) => void;
  onDraw: (d: DrawStyle) => void;
  onColour: (c: ColourStyle) => void;
  /** Colouring your own drawing: there is only one way, so no toggle. */
  ownDrawing: boolean;
}) {
  const current = flow.step;
  const item = (step: Step, n: number, name: string) => (
    <button
      type="button"
      className={styles.step}
      aria-current={current === step ? "step" : undefined}
      onClick={() => onGo(step)}
    >
      <span className={styles.stepNumber}>{n}</span>
      {name}
    </button>
  );
  return (
    <nav className={styles.steps} aria-label="Today’s steps">
      {item("draw", 1, "Draw")}
      <span className={styles.stepJoin} aria-hidden />
      {item("colour", 2, "Colour")}
      {current === "draw" ? (
        <Toggle
          label="How to draw"
          options={[
            ["trace", "Trace"],
            ["free", "Free"],
          ]}
          value={flow.draw}
          onChange={onDraw}
        />
      ) : ownDrawing ? null : (
        <Toggle
          label="How to colour"
          options={[
            ["guided", "Guided"],
            ["free", "Free"],
          ]}
          value={flow.colour}
          onChange={onColour}
        />
      )}
    </nav>
  );
}

interface Props {
  mandala: Mandala;
}

export function Journey({ mandala }: Props) {
  const date = mandala.date;
  const [flow, setFlowState] = useState<DayFlow | null>(null);
  // A free drawing with nothing closed to colour: colour the day's mandala instead.
  const [mandalaInstead, setMandalaInstead] = useState(false);

  useEffect(() => {
    // Saved journeys and preferences live on the device.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFlowState(loadFlow(date));
  }, [date]);

  if (!flow) return <div className={styles.placeholder} aria-hidden />;

  const update = (next: Partial<DayFlow>) => {
    const merged = { ...flow, ...next };
    setFlowState(merged);
    saveFlow(merged);
  };

  const chooseDraw = (draw: DrawStyle) => {
    savePreferences({ draw });
    update({ draw, step: "draw" });
  };
  const chooseColour = (colour: ColourStyle) => {
    savePreferences({ colour });
    update({ colour });
  };
  /** On to colouring. Moving on without drawing anything is a skip, remembered for tomorrow. */
  const toColour = () => {
    const drew = hasDrawing(date, flow.draw);
    if (flow.draw !== "skip") savePreferences({ draw: drew ? flow.draw! : "skip" });
    update({ step: "colour", draw: drew ? flow.draw : "skip" });
  };
  const go = (step: Step) => {
    if (step === flow.step) return;
    if (step === "colour") return toColour();
    // Back to a skipped drawing: start with tracing.
    if (flow.draw === "skip" || !flow.draw) update({ step, draw: "trace" });
    else update({ step });
  };

  const number = mandalaNumber(date);
  // After drawing freely, you colour the shapes you drew.
  const ownDrawing = flow.step === "colour" && flow.draw === "free" && !mandalaInstead;
  let body;
  if (flow.step === "draw" && flow.draw === "free") {
    body = <DrawBoard key={`${date}:free`} mandala={mandala} onNext={toColour} />;
  } else if (flow.step === "draw") {
    body = <TraceBoard key={`${date}:trace`} mandala={mandala} onNext={toColour} />;
  } else if (ownDrawing) {
    body = (
      <DrawingColourBoard
        key={`${date}:own`}
        mandala={mandala}
        finishTitle={number ? `Mandala No. ${number} is complete` : undefined}
        onBackToDrawing={() => update({ step: "draw" })}
        onColourMandala={() => setMandalaInstead(true)}
      />
    );
  } else {
    const colour = flow.colour ?? "guided";
    body = (
      <ColouringBoard
        key={`${date}:${colour}`}
        mandala={mandala}
        mode={colour}
        overlay={<DrawingLayer mandala={mandala} style={flow.draw} />}
        finishTitle={number ? `Mandala No. ${number} is complete` : undefined}
        onSwitchMode={() => chooseColour("free")}
      />
    );
  }

  return (
    <>
      <Steps
        flow={flow}
        onGo={go}
        onDraw={chooseDraw}
        onColour={chooseColour}
        ownDrawing={ownDrawing}
      />
      {body}
    </>
  );
}
