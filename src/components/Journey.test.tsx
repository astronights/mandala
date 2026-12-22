// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { generateMandala } from "@/lib/mandala";
import { encodeInked, TRACE_MODEL_VERSION, traceModelFor } from "@/lib/trace";
import {
  loadFlow,
  loadPreferences,
  saveDrawing,
  saveTrace,
  savePreferences,
} from "@/lib/storage/progress";
import { Journey } from "./Journey";

const DATE = "2026-12-22";
const mandala = generateMandala(DATE);

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
});

const steps = () => screen.getByRole("navigation", { name: "Today’s steps" });
const current = () => steps().querySelector("[aria-current=step]")!.textContent;

describe("Journey", () => {
  const toggle = (name: string) => screen.getByRole("group", { name });

  it("starts straight away on tracing, then the day's colours: no choices to make", async () => {
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    expect(await screen.findByTestId("trace-surface")).toBeInTheDocument();
    expect(current()).toMatch(/^1Draw$/);
    expect(within(toggle("How to draw")).getByRole("button", { name: "Trace" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Colour it →" }));
    expect(screen.getByRole("radiogroup", { name: "Colour" })).toBeInTheDocument();
    expect(within(toggle("How to colour")).getByRole("button", { name: "Guided" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("the toggles switch how each step is done, and are remembered", async () => {
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await screen.findByTestId("trace-surface");
    await user.click(within(toggle("How to draw")).getByRole("button", { name: "Free" }));
    expect(screen.getByTestId("draw-surface")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^2\s*Colour/ }));
    await user.click(within(toggle("How to colour")).getByRole("button", { name: "Free" }));
    expect(screen.getByRole("radio", { name: "Eraser" })).toBeInTheDocument();
    expect(loadPreferences()).toMatchObject({ colour: "free" });
  });

  it("moving on with something drawn keeps the style for tomorrow", async () => {
    saveDrawing(DATE, [{ c: 1, k: 0, p: [0, -100, 0, -200] }]);
    savePreferences({ draw: "free" });
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await user.click(await screen.findByRole("button", { name: "Colour it →" }));
    expect(loadPreferences()).toMatchObject({ draw: "free" });
    expect(loadFlow(DATE)).toMatchObject({ step: "colour", draw: "free" });
  });

  it("moving on without drawing is a skip, remembered; going back starts with tracing", async () => {
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await screen.findByTestId("trace-surface");
    await user.click(screen.getByRole("button", { name: /^2\s*Colour/ }));
    expect(screen.getByRole("radiogroup", { name: "Colour" })).toBeInTheDocument();
    expect(loadPreferences()).toMatchObject({ draw: "skip" });
    await user.click(screen.getByRole("button", { name: /^1\s*Draw/ }));
    expect(screen.getByTestId("trace-surface")).toBeInTheDocument();
  });

  it("starts a new day the way the last one went", async () => {
    savePreferences({ draw: "free", colour: "free" });
    render(<Journey mandala={mandala} />);
    expect(await screen.findByTestId("draw-surface")).toBeInTheDocument();
  });

  it("a remembered skip opens straight on colouring", async () => {
    savePreferences({ draw: "skip", colour: "guided" });
    render(<Journey mandala={mandala} />);
    expect(await screen.findByRole("radiogroup", { name: "Colour" })).toBeInTheDocument();
  });

  it("can go back from colouring to drawing", async () => {
    savePreferences({ draw: "trace", colour: "guided" });
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await user.click(await screen.findByRole("button", { name: "Colour it →" }));
    await user.click(screen.getByRole("button", { name: /^1\s*Draw/ }));
    expect(screen.getByTestId("trace-surface")).toBeInTheDocument();
  });

  it("shows today's tracing on top while colouring", async () => {
    const model = traceModelFor(mandala);
    saveTrace({
      date: DATE,
      model: TRACE_MODEL_VERSION,
      ink: 2,
      inked: encodeInked([0, 1, 2], model.chunks.length),
    });
    savePreferences({ draw: "trace", colour: "guided" });
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await user.click(await screen.findByRole("button", { name: "Colour it →" }));
    const layer = await screen.findByTestId("drawing-layer");
    const path = layer.querySelector("path")!;
    expect(path).toHaveAttribute("stroke", mandala.palette.colours[2].css);
    expect(path.getAttribute("d")).toMatch(/^M/);
  });

  it("shows today's free drawing on top while colouring", async () => {
    saveDrawing(DATE, [{ c: 1, k: 4, p: [0, -100, 0, -200] }]);
    savePreferences({ draw: "free", colour: "free" });
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await user.click(await screen.findByRole("button", { name: "Colour it →" }));
    const layer = await screen.findByTestId("drawing-layer");
    expect(layer.querySelectorAll("path")).toHaveLength(8); // 4 lines: 4 rotations × mirror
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
