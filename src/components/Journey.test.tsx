// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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
  it("first asks how to draw, offering a skip", async () => {
    render(<Journey mandala={mandala} />);
    expect(
      await screen.findByRole("heading", { name: "First, draw today’s mandala" }),
    ).toBeInTheDocument();
    expect(current()).toMatch(/^1Draw$/);
    expect(screen.getByRole("button", { name: /Trace today’s lines/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Draw freely/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skip drawing today" })).toBeInTheDocument();
  });

  it("goes trace → colour choice → guided colouring, remembering each choice", async () => {
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await user.click(await screen.findByRole("button", { name: /Trace today’s lines/ }));
    expect(screen.getByTestId("trace-surface")).toBeInTheDocument();
    expect(current()).toMatch(/Draw · Trace/);

    await user.click(screen.getByRole("button", { name: "Colour it →" }));
    expect(screen.getByRole("heading", { name: "Now, colour it" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Today’s colours/ }));
    expect(screen.getByRole("radiogroup", { name: "Colour" })).toBeInTheDocument();
    expect(current()).toMatch(/Colour · Guided/);

    expect(loadPreferences()).toMatchObject({ draw: "trace", colour: "guided" });
    expect(loadFlow(DATE)).toMatchObject({ step: "colour", draw: "trace", colour: "guided" });
  });

  it("skipping drawing goes straight to colouring", async () => {
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await user.click(await screen.findByRole("button", { name: "Skip drawing today" }));
    expect(screen.getByRole("heading", { name: "Now, colour it" })).toBeInTheDocument();
    // Going back to a skipped drawing offers the choice again.
    await user.click(screen.getByRole("button", { name: /^1\s*Draw/ }));
    expect(
      screen.getByRole("heading", { name: "First, draw today’s mandala" }),
    ).toBeInTheDocument();
  });

  it("starts a new day the way the last one went", async () => {
    savePreferences({ draw: "free", colour: "free" });
    render(<Journey mandala={mandala} />);
    expect(await screen.findByTestId("draw-surface")).toBeInTheDocument();
    expect(current()).toMatch(/Draw · Free/);
  });

  it("a remembered skip opens straight on colouring", async () => {
    savePreferences({ draw: "skip", colour: "guided" });
    render(<Journey mandala={mandala} />);
    expect(await screen.findByRole("radiogroup", { name: "Colour" })).toBeInTheDocument();
  });

  it("'change' offers the choice again for the current step", async () => {
    savePreferences({ draw: "trace", colour: "guided" });
    const user = userEvent.setup();
    render(<Journey mandala={mandala} />);
    await screen.findByTestId("trace-surface");
    await user.click(screen.getByRole("button", { name: "change" }));
    expect(
      screen.getByRole("heading", { name: "First, draw today’s mandala" }),
    ).toBeInTheDocument();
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
