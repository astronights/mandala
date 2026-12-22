// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { generateMandala } from "@/lib/mandala";
import { encodePoints, type Point, type Stroke } from "@/lib/draw";
import { loadDone, loadDrawingDay, saveDrawing } from "@/lib/storage/progress";
import { DrawingColourBoard } from "./DrawingColourBoard";

const DATE = "2026-11-18";
const mandala = generateMandala(DATE);
const toView = (_: SVGSVGElement, x: number, y: number) => [x, y] as Point;

afterEach(() => vi.restoreAllMocks());

const square = (cx: number, cy: number, h: number, k = 0): Stroke => ({
  c: 1,
  k,
  p: encodePoints([
    [cx - h, cy - h],
    [cx + h, cy - h],
    [cx + h, cy + h],
    [cx - h, cy + h],
    [cx - h, cy - h],
  ]),
});
// Three boxes in a row, and an open line.
const boxes = [square(-200, -200, 50), square(0, -200, 50), square(200, -200, 50)];

function setup(
  strokes: Stroke[] = boxes,
  props: Partial<Parameters<typeof DrawingColourBoard>[0]> = {},
) {
  saveDrawing(DATE, strokes);
  const utils = render(<DrawingColourBoard mandala={mandala} toView={toView} {...props} />);
  const ptr = (type: string, x: number, y: number, id = 1) =>
    fireEvent(
      screen.getByTestId("colour-drawing-surface"),
      Object.assign(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }), {
        pointerId: id,
      }),
    );
  const tap = (x: number, y: number) => {
    ptr("pointerdown", x, y);
    ptr("pointerup", x, y);
  };
  const fills = () => loadDrawingDay(DATE).fills;
  return { ...utils, ptr, tap, fills };
}

describe("DrawingColourBoard", () => {
  it("fills the closed shape you tap, keeping your lines; the background never fills", () => {
    const { tap, fills } = setup();
    expect(screen.getByTestId("shape-count")).toHaveTextContent("0 of 3 shapes");
    tap(0, 300); // open background
    tap(-250, -200); // on a line
    expect(fills()).toHaveLength(0);
    tap(0, -200);
    expect(fills()).toEqual([{ c: 0, x: 0, y: -400, k: 0, n: 3 }]);
    expect(screen.getByTestId("shape-count")).toHaveTextContent("1 of 3 shapes");
    expect(loadDrawingDay(DATE).strokes).toHaveLength(3);
  });

  it("a swipe fills every shape it crosses, as one undo step", async () => {
    const user = userEvent.setup();
    const { ptr, fills } = setup();
    ptr("pointerdown", -260, -200);
    for (let x = -240; x <= 260; x += 20) ptr("pointermove", x, -200);
    ptr("pointerup", 260, -200);
    expect(fills()).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(fills()).toHaveLength(0);
  });

  it("doesn't refill a shape that already has the colour; a new colour repaints it", async () => {
    const user = userEvent.setup();
    const { tap, fills } = setup();
    tap(0, -200);
    tap(0, -200);
    expect(fills()).toHaveLength(1);
    await user.click(screen.getByRole("radio", { name: "Colour 3" }));
    tap(0, -200);
    expect(fills()).toHaveLength(2);
    expect(fills()[1].c).toBe(2);
  });

  it("a second finger turns a swipe into a pinch", () => {
    const { ptr, fills } = setup();
    ptr("pointerdown", -200, -200);
    ptr("pointermove", -150, -200);
    ptr("pointerdown", 0, 300, 2);
    ptr("pointermove", 200, -200);
    ptr("pointerup", 200, -200);
    expect(fills()).toHaveLength(1);
  });

  it("fills mirrored shapes too, with lines of symmetry", async () => {
    const user = userEvent.setup();
    const { tap, fills } = setup([square(0, -200, 50, mandala.symmetry)]);
    await user.click(
      within(screen.getByRole("group", { name: "Lines of symmetry" })).getByRole("button", {
        name: `${mandala.symmetry} lines`,
      }),
    );
    tap(0, -200);
    expect(fills()[0].k).toBe(mandala.symmetry);
  });

  it("Clear removes the colour but keeps your drawing; I'm done finishes", async () => {
    const user = userEvent.setup();
    const { tap, fills } = setup();
    tap(0, -200);
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(fills()).toHaveLength(0);
    expect(loadDrawingDay(DATE).strokes).toHaveLength(3);
    tap(0, -200);
    await user.click(screen.getByRole("button", { name: "I’m done" }));
    expect(screen.getByText("Today’s mandala is complete")).toBeInTheDocument();
    expect(loadDone(DATE, "draw")).not.toBeNull();
  });

  it("with nothing closed to colour, offers to go back or colour the mandala", async () => {
    const back = vi.fn();
    const mandalaInstead = vi.fn();
    const user = userEvent.setup();
    saveDrawing(DATE, [
      {
        c: 0,
        k: 0,
        p: encodePoints([
          [-100, 0],
          [100, 0],
        ]),
      },
    ]);
    render(
      <DrawingColourBoard
        mandala={mandala}
        toView={toView}
        onBackToDrawing={back}
        onColourMandala={mandalaInstead}
      />,
    );
    expect(screen.getByText(/no closed shapes/)).toBeInTheDocument();
    expect(screen.queryByTestId("colour-drawing-surface")).toBeNull();
    await user.click(screen.getByRole("button", { name: "← Back to drawing" }));
    await user.click(screen.getByRole("button", { name: "Colour today’s mandala instead" }));
    expect(back).toHaveBeenCalled();
    expect(mandalaInstead).toHaveBeenCalled();
  });
});
