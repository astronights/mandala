// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateMandala } from "./mandala";
import { saveDone } from "./storage/progress";
import { cardSvg, shareDay, shareText, streak } from "./share";

const DATE = "2026-12-26";
const mandala = generateMandala(DATE);

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("streak", () => {
  it("counts days finished in a row, ending today", () => {
    expect(streak(DATE)).toBe(0);
    saveDone(DATE, "guided");
    saveDone("2026-12-25", "guided");
    saveDone("2026-12-24", "free"); // days finished before free colouring went still count
    saveDone("2026-12-22", "guided"); // after a gap: not part of this run
    expect(streak(DATE)).toBe(3);
  });
});

describe("shareText", () => {
  it("names the mandala, and the streak once there is one", () => {
    expect(shareText(DATE, 1)).toBe("Mandala No. 38 🪷 traced and coloured");
    expect(shareText(DATE, 5)).toBe("Mandala No. 38 🪷 traced and coloured · 🔥 5 days");
  });
});

describe("cardSvg", () => {
  it("draws today's mandala in its colours, with its number and the streak", () => {
    const svg = cardSvg(mandala, 5, "Sat, Dec 26");
    expect(svg).toMatch(/^<svg /);
    expect(svg.match(/<path /g)).toHaveLength(mandala.regions.length);
    expect(svg).toContain("Mandala No. 38");
    expect(svg).toContain("Sat, Dec 26 · 5 days in a row");
    expect(svg).toContain(mandala.palette.colours[mandala.suggested[mandala.regions[0].group]].css);
  });
});

describe("shareDay", () => {
  it("uses the share sheet with the text and link where images can't be shared", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { share, canShare: () => false });
    saveDone(DATE, "guided");
    expect(await shareDay(mandala, "https://example.test/", "Sat, Dec 26")).toBe("shared");
    expect(share).toHaveBeenCalledWith({
      text: "Mandala No. 38 🪷 traced and coloured",
      url: "https://example.test/",
    });
  });

  it("copies the text and link where there's no share sheet", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await shareDay(mandala, "https://example.test/", "Sat, Dec 26")).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(
      "Mandala No. 38 🪷 traced and coloured\nhttps://example.test/",
    );
  });

  it("treats closing the share sheet as a cancel, not a failure", async () => {
    const share = vi.fn().mockRejectedValue(new DOMException("no", "AbortError"));
    vi.stubGlobal("navigator", { share });
    expect(await shareDay(mandala, "https://example.test/", "Sat, Dec 26")).toBe("cancelled");
  });
});
