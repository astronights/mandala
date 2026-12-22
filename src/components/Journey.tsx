"use client";

import { useEffect, useMemo, useState } from "react";
import { mandalaNumber, type Mandala } from "@/lib/mandala";
import { chunksPath, decodeInked, TRACE_MODEL_VERSION, traceModelFor } from "@/lib/trace";
import {
  hasDrawing,
  loadFlow,
  loadTrace,
  savePreferences,
  saveFlow,
  type ColourStyle,
  type DayFlow,
  type Step,
} from "@/lib/storage/progress";
import { ColouringBoard } from "./ColouringBoard";
import { TraceBoard } from "./TraceBoard";
import styles from "./Journey.module.css";

/**
 * The day's journey: trace the mandala, then colour it. Tracing can be
 * skipped (and the skip is remembered for tomorrow). Colouring is guided by
 * the day's colours or free, switched by a toggle in the steps bar.
 */

/** How faint the mandala's own lines are under your tracing, while colouring. */
export const LINES_UNDER_TRACING = 0.35;

/** Your tracing, the day's lines in ink, shown on top while you colour. */
export function TraceLayer({ mandala }: { mandala: Mandala }) {
  const d = useMemo(() => {
    const saved = loadTrace(mandala.date, TRACE_MODEL_VERSION);
    if (!saved) return null;
    const model = traceModelFor(mandala);
    return chunksPath(model, decodeInked(saved.inked, model.chunks.length)) || null;
  }, [mandala]);
  if (!d) return null;
  return (
    <path
      d={d}
      fill="none"
      stroke="var(--ink)"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      vectorEffect="non-scaling-stroke"
    />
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
  onColour,
}: {
  flow: DayFlow;
  onGo: (s: Step) => void;
  onColour: (c: ColourStyle) => void;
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
      {item("draw", 1, "Trace")}
      <span className={styles.stepJoin} aria-hidden />
      {item("colour", 2, "Colour")}
      {current === "colour" && (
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

  const chooseColour = (colour: ColourStyle) => {
    savePreferences({ colour });
    update({ colour });
  };
  /** On to colouring. Moving on without tracing anything is a skip, remembered for tomorrow. */
  const toColour = () => {
    const traced = hasDrawing(date, "trace");
    savePreferences({ draw: traced ? "trace" : "skip" });
    update({ step: "colour", draw: traced ? "trace" : "skip" });
  };
  const go = (step: Step) => {
    if (step === flow.step) return;
    if (step === "colour") return toColour();
    update({ step, draw: "trace" });
  };

  const number = mandalaNumber(date);
  const traced = flow.step === "colour" && hasDrawing(date, "trace");
  const colour = flow.colour ?? "guided";
  const body =
    flow.step === "draw" ? (
      <TraceBoard key={`${date}:trace`} mandala={mandala} onNext={toColour} />
    ) : (
      <ColouringBoard
        key={`${date}:${colour}`}
        mandala={mandala}
        mode={colour}
        overlay={traced ? <TraceLayer mandala={mandala} /> : undefined}
        lineOpacity={traced ? LINES_UNDER_TRACING : undefined}
        finishTitle={number ? `Mandala No. ${number} is complete` : undefined}
        onSwitchMode={() => chooseColour("free")}
      />
    );

  return (
    <>
      <Steps flow={flow} onGo={go} onColour={chooseColour} />
      {body}
    </>
  );
}
