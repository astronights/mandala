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
  type DayFlow,
  type Step,
} from "@/lib/storage/progress";
import { ColouringBoard } from "./ColouringBoard";
import { TraceBoard } from "./TraceBoard";
import styles from "./Journey.module.css";

/**
 * The day's journey: trace the mandala, then colour it with the day's
 * colours. Tracing can be skipped (and the skip is remembered for tomorrow).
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

function Steps({ flow, onGo }: { flow: DayFlow; onGo: (s: Step) => void }) {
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
  const body =
    flow.step === "draw" ? (
      <TraceBoard key={`${date}:trace`} mandala={mandala} onNext={toColour} />
    ) : (
      <ColouringBoard
        key={`${date}:guided`}
        mandala={mandala}
        overlay={traced ? <TraceLayer mandala={mandala} /> : undefined}
        lineOpacity={traced ? LINES_UNDER_TRACING : undefined}
        finishTitle={number ? `Mandala No. ${number} is complete` : undefined}
      />
    );

  return (
    <>
      <Steps flow={flow} onGo={go} />
      {body}
    </>
  );
}
