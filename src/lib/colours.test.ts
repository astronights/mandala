import { describe, expect, it } from "vitest";
import { addRecent, hueTrack, isOwnColour, lightTrack, MAX_RECENT, ownColour } from "./colours";

describe("ownColour", () => {
  it("keeps soft tones gentle and lets any colour go deep or bright", () => {
    expect(ownColour("soft", 200, 0)).toBe("oklch(0.58 0.09 200)");
    expect(ownColour("soft", 200, 100)).toBe("oklch(0.93 0.09 200)");
    expect(ownColour("any", 10, 0)).toBe("oklch(0.3 0.22 10)");
  });

  it("wraps the hue and clamps the light", () => {
    expect(ownColour("soft", 370, 150)).toBe("oklch(0.93 0.09 10)");
    expect(ownColour("soft", -30, -5)).toBe("oklch(0.58 0.09 330)");
  });
});

describe("isOwnColour", () => {
  it("accepts what the picker makes and nothing else", () => {
    expect(isOwnColour(ownColour("soft", 120, 40))).toBe(true);
    expect(isOwnColour(ownColour("any", 0, 100))).toBe(true);
    for (const bad of ["red", "oklch(0.5 0.1 20) ; x", "url(x)", 5, null, "oklch(2 0.1 20)"]) {
      expect(isOwnColour(bad)).toBe(false);
    }
  });
});

describe("addRecent", () => {
  it("puts the newest first without repeats, keeping a few", () => {
    expect(addRecent(["a", "b"], "c")).toEqual(["c", "a", "b"]);
    expect(addRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(addRecent(["a", "b", "c"], "d")).toHaveLength(MAX_RECENT);
  });
});

it("builds slider tracks", () => {
  expect(hueTrack("soft")).toMatch(/^linear-gradient\(90deg, oklch/);
  expect(lightTrack("any", 40)).toContain("oklch(0.3 0.22 40)");
});
