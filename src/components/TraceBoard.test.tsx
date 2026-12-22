// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { generateMandala } from "@/lib/mandala";
import { encodeInked, TRACE_MODEL_VERSION, traceModelFor, type Point } from "@/lib/trace";
import { loadTrace, saveTrace } from "@/lib/storage/progress";
import { AUTO_NEXT_MS, defaultInk, TraceBoard } from "./TraceBoard";

const DATE = "2026-12-22";
const mandala = generateMandala(DATE);
const model = traceModelFor(mandala);
// jsdom has no layout: treat client coordinates as view coordinates, 1 unit per px.
const toView = (_: SVGSVGElement, x: number, y: number) => [x, y] as Point;
const unitsPerPx = () => 0.5; // tolerance 14px → 7 units

afterEach(() => vi.restoreAllMocks());

function setup(props: Partial<Parameters<typeof TraceBoard>[0]> = {}) {
  const utils = render(
    <TraceBoard mandala={mandala} toView={toView} unitsPerPx={unitsPerPx} {...props} />,
  );
  const surface = () => screen.getByTestId("trace-surface");
  const ptr = (type: string, x: number, y: number, id = 1) =>
    fireEvent(
      surface(),
      Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }), {
        pointerId: id,
      }),
    );
  /** Follow a list of points with one finger. */
  const follow = (pts: Point[], id = 1) => {
    ptr("pointerdown", ...pts[0], id);
    for (const p of pts.slice(1)) ptr("pointermove", ...p, id);
    ptr("pointerup", ...pts[pts.length - 1], id);
  };
  const inkedCount = () => screen.getByTestId("inked").querySelectorAll("path").length;
  return { ...utils, ptr, follow, inkedCount };
}

/** A long chunk away from the centre, with a lead-in so the dead zone is passed. */
const chunk = model.chunks.reduce((a, b) => (b.pts.length > a.pts.length ? b : a));
const leadIn = (pts: Point[]): Point[] => {
  const [x, y] = pts[0];
  return [[x - 20, y], [x - 10, y], ...pts];
};

describe("TraceBoard", () => {
  it("starts untraced, over a faint stencil, with the darkest colour as ink", () => {
    const { container, inkedCount } = setup({ persist: false });
    expect(container.querySelector("svg[role=img] > g")).toHaveAttribute("opacity", "0.32");
    expect(inkedCount()).toBe(0);
    expect(screen.getByTestId("trace-progress")).toHaveTextContent("0% traced");
    expect(screen.getByRole("radio", { name: `Ink ${defaultInk(mandala) + 1}` })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("inks lines as the finger follows them, in every mirrored copy", () => {
    const { follow, inkedCount } = setup({ persist: false });
    follow(leadIn(chunk.pts));
    expect(inkedCount()).toBeGreaterThanOrEqual(mandala.symmetry);
    expect(screen.getByTestId("trace-progress")).not.toHaveTextContent("0% traced");
  });

  it("traces just one copy with symmetry off", async () => {
    const user = userEvent.setup();
    const { follow, inkedCount } = setup({ persist: false });
    const group = screen.getByRole("group", { name: "Lines of symmetry" });
    await user.click(within(group).getByRole("button", { name: "No symmetry" }));
    follow(leadIn(chunk.pts));
    expect(inkedCount()).toBeGreaterThan(0);
    expect(inkedCount()).toBeLessThan(mandala.symmetry);
  });

  it("doesn't ink anything for a tap or a second finger", () => {
    const { ptr, inkedCount } = setup({ persist: false });
    const [x, y] = chunk.pts[0];
    ptr("pointerdown", x, y);
    ptr("pointermove", x + 1, y);
    ptr("pointerup", x + 1, y);
    expect(inkedCount()).toBe(0);
    ptr("pointerdown", x - 20, y, 1);
    ptr("pointerdown", 0, 0, 2);
    for (const p of chunk.pts) ptr("pointermove", ...p, 1);
    expect(inkedCount()).toBe(0);
  });

  it("saves tracing and the ink, and restores them", async () => {
    const user = userEvent.setup();
    const first = setup();
    await user.click(screen.getByRole("radio", { name: "Ink 2" }));
    first.follow(leadIn(chunk.pts));
    const n = first.inkedCount();
    expect(loadTrace(DATE, TRACE_MODEL_VERSION)).toMatchObject({ ink: 1 });
    first.unmount();

    const second = setup();
    expect(second.inkedCount()).toBe(n);
    expect(screen.getByRole("radio", { name: "Ink 2" })).toHaveAttribute("aria-checked", "true");
  });

  it("ignores saved tracing from another trace model", () => {
    saveTrace({ date: DATE, model: TRACE_MODEL_VERSION + 1, ink: 0, inked: "/////w==" });
    const { inkedCount } = setup();
    expect(inkedCount()).toBe(0);
  });

  it("moves on to colouring", async () => {
    const onNext = vi.fn();
    const user = userEvent.setup();
    setup({ persist: false, onNext });
    await user.click(screen.getByRole("button", { name: "Colour it →" }));
    expect(onNext).toHaveBeenCalled();
  });

  it("moves on by itself, after a pause, when the last line is traced", async () => {
    // Everything traced but the chunk (and its copies) that the finger will follow.
    const left = new Set<number>();
    const probe = setup(); // same symmetry as the board below: none by default
    probe.follow(leadIn(chunk.pts));
    probe.container
      .querySelectorAll("[data-testid=inked] path[data-chunk]")
      .forEach((p) => left.add(Number(p.getAttribute("data-chunk"))));
    probe.unmount();
    localStorage.clear();
    const rest = model.chunks.map((_, i) => i).filter((i) => !left.has(i));
    saveTrace({
      date: DATE,
      model: TRACE_MODEL_VERSION,
      ink: 0,
      inked: encodeInked(rest, model.chunks.length),
    });

    const onNext = vi.fn();
    const { follow } = setup({ onNext });
    expect(screen.getByText("Follow the faint lines")).toBeInTheDocument();
    follow(leadIn(chunk.pts));
    expect(screen.getByTestId("trace-progress")).toHaveTextContent("100% traced");
    expect(screen.getByText(/On to colouring/)).toBeInTheDocument();
    expect(onNext).not.toHaveBeenCalled();
    await waitFor(() => expect(onNext).toHaveBeenCalledTimes(1), { timeout: AUTO_NEXT_MS + 1000 });
  });

  it("stays put when opened already traced, to look at it again", async () => {
    const all = model.chunks.map((_, i) => i);
    saveTrace({
      date: DATE,
      model: TRACE_MODEL_VERSION,
      ink: 0,
      inked: encodeInked(all, all.length),
    });
    const onNext = vi.fn();
    setup({ onNext });
    expect(screen.getByText("Beautifully traced")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, AUTO_NEXT_MS + 300));
    expect(onNext).not.toHaveBeenCalled();
  });

  it("reports tracing as its own mode", () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));
    const { follow, unmount } = setup();
    follow(leadIn(chunk.pts));
    unmount(); // flushes the report
    const sent = fetchSpy.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(sent.at(-1)).toMatchObject({ mode: "trace", completed: false });
    expect(sent.at(-1).progress).toBeGreaterThan(0);
  });
});
