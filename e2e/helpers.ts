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

/** Switch today's colouring to free ("Your own way") through the steps bar. */
export async function switchToFreeColouring(page: Page) {
  await page.getByRole("button", { name: "change" }).click();
  await page.getByRole("button", { name: /Your own way/ }).click();
}
