import type { Page } from "@playwright/test";

type Prefs = { draw?: "trace" | "free" | "skip"; colour?: "guided" | "free"; symmetry?: number };

/**
 * Start as a returning player whose last session went this way, so the day
 * opens straight on that step. Only seeds an empty device: anything the app
 * saves during the test survives reloads.
 */
export async function returningPlayer(
  page: Page,
  prefs: Prefs = { draw: "skip", colour: "guided" },
) {
  await page.addInitScript((p) => {
    const key = "mandala:v1:prefs";
    if (!localStorage.getItem(key)) {
      localStorage.setItem(key, JSON.stringify({ v: 1, symmetry: 1000, ...p }));
    }
  }, prefs);
}

/** A point on a glowing piece (one that wants the selected colour) that is on top there. */
export async function glowingPoint(page: Page) {
  const find = () =>
    page.evaluate(() => {
      for (const p of document.querySelectorAll<SVGPathElement>("main svg path[data-index]")) {
        if (!p.getAttribute("fill")?.startsWith("color-mix")) continue;
        const r = p.getBoundingClientRect();
        if (r.width < 8) continue;
        for (const fx of [0.5, 0.4, 0.6])
          for (const fy of [0.5, 0.4, 0.6]) {
            const x = r.left + r.width * fx;
            const y = r.top + r.height * fy;
            if (document.elementFromPoint(x, y) === p) return { x, y };
          }
      }
      return null;
    });
  let point = await find();
  // None of this colour in view (e.g. zoomed in): try the others.
  const swatches = page.getByRole("radio", { name: /^Colour \d+$/ });
  for (let i = 0; !point && i < (await swatches.count()); i++) {
    await swatches.nth(i).click();
    point = await find();
  }
  if (!point) throw new Error("no glowing piece in view");
  return point;
}
