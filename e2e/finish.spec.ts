import { expect, test, type Page } from "@playwright/test";
import { returningPlayer } from "./helpers";

async function tapGlowingPiece(page: Page) {
  const point = await page.evaluate(() => {
    for (const p of document.querySelectorAll<SVGPathElement>("main svg path[data-index]")) {
      if (!p.getAttribute("fill")?.startsWith("color-mix")) continue;
      p.scrollIntoView({ block: "center" });
      const r = p.getBoundingClientRect();
      if (r.width < 6) continue;
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (document.elementFromPoint(x, y) === p) return { x, y };
    }
    return null;
  });
  expect(point).not.toBeNull();
  await page.mouse.click(point!.x, point!.y);
}

test("finishing guided colouring early reveals the design and counts down to tomorrow", async ({
  page,
}) => {
  await returningPlayer(page);
  await page.goto("/");
  await expect(page.locator("main svg path[data-index]").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "I’m done" })).toHaveCount(0);
  await tapGlowingPiece(page);
  await page.getByRole("button", { name: "I’m done" }).click();

  await expect(page.getByText(/^Mandala No\. \d+ is complete$/)).toBeVisible();
  await expect(page.getByTestId("countdown")).toHaveText(/^(\d+h )?\d+m$|less than a minute/);
  // The rest of the design blooms in: no bare paper left.
  await expect
    .poll(() =>
      page
        .locator("main svg path[data-index]")
        .evaluateAll((els) => els.filter((e) => e.getAttribute("fill") === "var(--paper)").length),
    )
    .toBe(0);

  // Still finished when reopened today.
  await page.reload();
  await expect(page.getByText(/^Mandala No\. \d+ is complete$/)).toBeVisible();

  // Free colouring is offered as something to do next.
  await page.getByRole("button", { name: "Colour it freely" }).click();
  await expect(
    page.getByRole("group", { name: "How to colour" }).locator("[aria-pressed=true]"),
  ).toHaveText("Free");
  await expect(page.getByRole("radio", { name: "Eraser" })).toBeVisible();
});
