// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { generateMandala } from "@/lib/mandala";
import { ShareButton } from "./ShareButton";

const mandala = generateMandala("2026-12-26");
afterEach(() => vi.unstubAllGlobals());

it("copies the day's line and link where there's no share sheet, and says so", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  render(<ShareButton mandala={mandala} />);
  // A plain click: user-event would put in its own clipboard.
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  expect(await screen.findByText("Copied, ready to paste")).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^Mandala No\. 38 🪷/));
});
