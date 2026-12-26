// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { generateMandala } from "@/lib/mandala";
import { chunksPath, encodeInked, TRACE_MODEL_VERSION, traceModelFor } from "@/lib/trace";
import { loadFlow, loadPreferences, saveTrace, savePreferences } from "@/lib/storage/progress";
import { Journey, LINES_UNDER_TRACING } from "./Journey";

const DATE = "2026-12-22";
const mandala = generateMandala(DATE);

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
});

const steps = () => screen.getByRole("navigation", { name: "Today’s steps" });
const current = () => steps().querySelector("[aria-current=step]")!.textContent;

describe("Journey", () => {
  const traceSome = () => {
    const model = traceModelFor(mandala);
    saveTrace({
      date: DATE,
      model: TRACE_MODEL_VERSION,
      ink: 0,
      inked: encodeInked([0, 1, 2], model.chunks.length),
    });
  };

  it("starts straight away on tracing, then the day's colours: no choices to make", async () => {
    traceSome();
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    expect(await screen.findByTestId("trace-surface")).toBeInTheDocument();
    expect(current()).toMatch(/^1Trace$/);
    expect(screen.queryByRole("group", { name: "How to draw" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Colour it →" }));
    expect(screen.getByRole("radiogroup", { name: "Colour" })).toBeInTheDocument();
    // Colouring is guided by the day's colours: nothing to switch.
    expect(screen.queryByRole("group", { name: "How to colour" })).toBeNull();
    expect(screen.queryByRole("radio", { name: "Eraser" })).toBeNull();
    expect(loadFlow(DATE)).toMatchObject({ step: "colour", draw: "trace" });
    expect(loadPreferences()).toMatchObject({ draw: "trace" });
  });

  it("skipping to colouring is remembered; going back starts with tracing", async () => {
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await screen.findByTestId("trace-surface");
    await user.click(screen.getByRole("button", { name: "Skip to colouring" }));
    expect(screen.getByRole("radiogroup", { name: "Colour" })).toBeInTheDocument();
    expect(loadPreferences()).toMatchObject({ draw: "skip" });
    await user.click(screen.getByRole("button", { name: /^1\s*Trace/ }));
    expect(screen.getByTestId("trace-surface")).toBeInTheDocument();
  });

  it("a remembered skip opens straight on colouring", async () => {
    savePreferences({ draw: "skip", colour: "guided" });
    render(<Journey mandala={mandala} />);
    expect(await screen.findByRole("radiogroup", { name: "Colour" })).toBeInTheDocument();
  });

  const inkLayer = () => screen.getByTestId("drawing-layer").querySelector("path")!;
  const allLines = () => {
    const model = traceModelFor(mandala);
    return chunksPath(
      model,
      model.chunks.map((_, i) => i),
    );
  };

  it("colours a fully traced mandala in ink, even if only some was traced", async () => {
    traceSome();
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await user.click(await screen.findByRole("button", { name: "Colour it →" }));
    await screen.findByTestId("drawing-layer");
    expect(inkLayer()).toHaveAttribute("stroke", "var(--ink)");
    expect(inkLayer()).toHaveAttribute("d", allLines());
    const lines = document.querySelector("path[data-index]")!.parentElement!;
    expect(lines).toHaveAttribute("stroke-opacity", String(LINES_UNDER_TRACING));
    // Your own tracing is kept, to carry on with later.
    await user.click(screen.getByRole("button", { name: /^1\s*Trace/ }));
    expect(screen.getByTestId("trace-progress")).not.toHaveTextContent("100% traced");
  });

  it("colours a fully traced mandala after skipping, too", async () => {
    savePreferences({ draw: "skip", colour: "guided" });
    render(<Journey mandala={mandala} />);
    await screen.findByRole("radiogroup", { name: "Colour" });
    expect(inkLayer()).toHaveAttribute("d", allLines());
  });

  it("finishing names the mandala by its number", async () => {
    savePreferences({ draw: "skip", colour: "guided" });
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await screen.findByRole("radiogroup", { name: "Colour" });
    const piece = document.querySelector<SVGPathElement>("path[data-index]")!;
    const want = mandala.suggested[mandala.regions[0].group];
    await user.click(screen.getByRole("radio", { name: new RegExp(`^Colour ${want + 1}`) }));
    await user.click(piece);
    await user.click(screen.getByRole("button", { name: "I’m done" }));
    expect(await screen.findByText(/^Mandala No\. \d+ is complete$/)).toBeInTheDocument();
  });
});
