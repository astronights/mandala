"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { mandalaNumber, type Mandala } from "@/lib/mandala";
import { BRUSH_WIDTH, decodePoints, strokePath } from "@/lib/draw";
import { chunksPath, decodeInked, TRACE_MODEL_VERSION, traceModelFor } from "@/lib/trace";
import {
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
import { FillImage } from "./FillImage";
import { MandalaSvg } from "./MandalaSvg";
import { TraceBoard } from "./TraceBoard";
import boardStyles from "./ColouringBoard.module.css";
import styles from "./Journey.module.css";

/**
 * The day's journey: draw the mandala (trace it, draw freely, or skip),
 * then colour it (the day's colours, or your own). Choices are remembered,
 * so tomorrow starts the way today went; each can be changed at any time.
 */

const DRAW_LABEL: Record<DrawStyle, string> = { trace: "Trace", free: "Free", skip: "Skipped" };
const COLOUR_LABEL: Record<ColourStyle, string> = { guided: "Guided", free: "Free" };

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
      <FillImage fills={content.fills} strokes={content.strokes} colours={content.colours} />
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

interface Option<T> {
  value: T;
  title: string;
  line: string;
  icon: string;
}

const DRAW_OPTIONS: Option<DrawStyle>[] = [
  {
    value: "trace",
    title: "Trace today’s lines",
    line: "Follow the faint lines and watch them ink in.",
    icon: "M4 18c3-6 6 2 9-4s5-6 7-2",
  },
  {
    value: "free",
    title: "Draw freely",
    line: "Your own lines, mirrored round the circle.",
    icon: "M12 4v16M4 12h16M6.5 6.5l11 11M17.5 6.5l-11 11",
  },
];

const COLOUR_OPTIONS: Option<ColourStyle>[] = [
  {
    value: "guided",
    title: "Today’s colours",
    line: "Pick a colour and tap the pieces that glow.",
    icon: "M12 3a9 9 0 1 0 9 9M12 3v9h9",
  },
  {
    value: "free",
    title: "Your own way",
    line: "Any of today’s colours, on any piece.",
    icon: "M4 20l4-1 11-11-3-3L5 16l-1 4zM14 6l3 3",
  },
];

function Choice<T extends string>({
  heading,
  options,
  onPick,
  skipLabel,
  onSkip,
}: {
  heading: string;
  options: Option<T>[];
  onPick: (v: T) => void;
  skipLabel?: string;
  onSkip?: () => void;
}) {
  return (
    <section className={styles.choice} aria-label={heading}>
      <h2 className={styles.choiceHeading}>{heading}</h2>
      <div className={styles.cards}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className={styles.card}
            onClick={() => onPick(o.value)}
          >
            <span className={styles.cardIcon} aria-hidden>
              <svg viewBox="0 0 24 24">
                <path d={o.icon} />
              </svg>
            </span>
            <span className={styles.cardTitle}>{o.title}</span>
            <span className={styles.cardLine}>{o.line}</span>
          </button>
        ))}
      </div>
      {skipLabel && onSkip && (
        <button type="button" className={styles.skip} onClick={onSkip}>
          {skipLabel}
        </button>
      )}
    </section>
  );
}

function Steps({
  flow,
  onGo,
  onChange,
}: {
  flow: DayFlow;
  onGo: (s: Step) => void;
  onChange: () => void;
}) {
  const current = flow.step;
  const chosen = current === "draw" ? flow.draw : flow.colour;
  const item = (step: Step, n: number, name: string, detail: string | null) => (
    <button
      type="button"
      className={styles.step}
      aria-current={current === step ? "step" : undefined}
      onClick={() => onGo(step)}
    >
      <span className={styles.stepNumber}>{n}</span>
      {name}
      {detail && <span className={styles.stepDetail}> · {detail}</span>}
    </button>
  );
  return (
    <nav className={styles.steps} aria-label="Today’s steps">
      {/* Only the current step shows how it's being done, to stay on one line. */}
      {item("draw", 1, "Draw", current === "draw" && flow.draw ? DRAW_LABEL[flow.draw] : null)}
      <span className={styles.stepJoin} aria-hidden />
      {item(
        "colour",
        2,
        "Colour",
        current === "colour" && flow.colour ? COLOUR_LABEL[flow.colour] : null,
      )}
      {chosen && chosen !== "skip" && (
        <button type="button" className={styles.change} onClick={onChange}>
          change
        </button>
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

  const chooseDraw = (draw: DrawStyle) => {
    savePreferences({ draw });
    update({ draw, step: draw === "skip" ? "colour" : "draw" });
  };
  const chooseColour = (colour: ColourStyle) => {
    savePreferences({ colour });
    update({ colour });
  };
  const go = (step: Step) => {
    // Going back to a skipped drawing offers the choice again.
    if (step === "draw" && flow.draw === "skip") update({ step, draw: null });
    else update({ step });
  };
  const change = () => (flow.step === "draw" ? update({ draw: null }) : update({ colour: null }));

  const number = mandalaNumber(date);
  let body;
  if (flow.step === "draw") {
    if (flow.draw === "trace") {
      body = (
        <TraceBoard
          key={`${date}:trace`}
          mandala={mandala}
          onNext={() => update({ step: "colour" })}
        />
      );
    } else if (flow.draw === "free") {
      body = (
        <DrawBoard
          key={`${date}:free`}
          mandala={mandala}
          onNext={() => update({ step: "colour" })}
        />
      );
    } else {
      body = (
        <Preview mandala={mandala} faint>
          <Choice
            heading="First, draw today’s mandala"
            options={DRAW_OPTIONS}
            onPick={chooseDraw}
            skipLabel="Skip drawing today"
            onSkip={() => chooseDraw("skip")}
          />
        </Preview>
      );
    }
  } else if (flow.colour) {
    body = (
      <ColouringBoard
        key={`${date}:${flow.colour}`}
        mandala={mandala}
        mode={flow.colour}
        overlay={<DrawingLayer mandala={mandala} style={flow.draw} />}
        finishTitle={number ? `Mandala No. ${number} is complete` : undefined}
        onSwitchMode={() => update({ colour: "free" })}
      />
    );
  } else {
    body = (
      <Preview mandala={mandala} overlay={<DrawingLayer mandala={mandala} style={flow.draw} />}>
        <Choice heading="Now, colour it" options={COLOUR_OPTIONS} onPick={chooseColour} />
      </Preview>
    );
  }

  return (
    <>
      <Steps flow={flow} onGo={go} onChange={change} />
      {body}
    </>
  );
}

/** The mandala on its own, with something in the dock below it. */
function Preview({
  mandala,
  faint = false,
  overlay,
  children,
}: {
  mandala: Mandala;
  faint?: boolean;
  overlay?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={boardStyles.board}>
      <div className={boardStyles.art}>
        <div className={boardStyles.square}>
          <MandalaSvg
            mandala={mandala}
            className={boardStyles.svg}
            strokeWidth={1}
            nonScalingStroke
            faint={faint}
            title={`Today's mandala`}
          >
            {overlay}
          </MandalaSvg>
        </div>
      </div>
      <div className={boardStyles.dock}>{children}</div>
    </div>
  );
}
