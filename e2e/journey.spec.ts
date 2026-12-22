import { expect, test, type Page } from "@playwright/test";

const steps = (page: Page) => page.getByRole("navigation", { name: "Today’s steps" });

/** Screen points along one of the mandala's own outlines (a background ring cell). */
async function outlinePoints(page: Page) {
  return page.evaluate(() => {
    const paths = Array.from(
      document.querySelectorAll<SVGPathElement>("main svg path[data-index]"),
    );
    const path = paths.find((p) => /^r[1-9]-base$/.test(p.dataset.group ?? "")) ?? paths[0];
    const ctm = path.getScreenCTM()!;
    const len = path.getTotalLength();
    const pts: { x: number; y: number }[] = [];
    for (let d = 0; d <= len * 0.6; d += 3) {
      const p = path.getPointAtLength(d).matrixTransform(ctm);
      pts.push({ x: p.x, y: p.y });
    }
    return pts;
  });
}

async function follow(page: Page, pts: { x: number; y: number }[], touch: boolean) {
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    const at = (p: { x: number; y: number }) => [{ x: p.x, y: p.y, id: 0 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(pts[0]) });
    for (const p of pts.slice(1)) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(p) });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await page.mouse.move(pts[0].x, pts[0].y);
    await page.mouse.down();
    for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y);
    await page.mouse.up();
  }
}

test.beforeEach(async ({ page }) => {
  await page.route("/api/play", (route) => route.fulfill({ status: 204 }));
  await page.goto("/");
  await expect(page.locator("main svg path[data-index]").first()).toBeVisible();
});

const pressed = (page: Page, group: string) =>
  page.getByRole("group", { name: group }).locator("[aria-pressed=true]");

test("a first visit: trace the mandala, then colour it, remembered on reload", async ({
  page,
  isMobile,
}) => {
  // No choices to make: today starts on tracing, the next line glowing.
  await expect(steps(page).locator("[aria-current=step]")).toHaveText(/Trace/);
  await expect(page.getByRole("group", { name: "How to draw" })).toHaveCount(0);
  await expect(page.getByTestId("trace-next")).toHaveCount(1);
  await expect(page.getByTestId("trace-progress")).toHaveText("0% traced");

  await follow(page, await outlinePoints(page), isMobile);
  await expect.poll(() => page.getByTestId("inked").locator("path").count()).toBeGreaterThan(0);
  await expect(page.getByTestId("trace-progress")).not.toHaveText("0% traced");

  await page.getByRole("button", { name: "Colour it →" }).click();
  await expect(pressed(page, "How to colour")).toHaveText("Guided");
  await expect(page.getByRole("radiogroup", { name: "Colour" })).toBeVisible();
  // Today's tracing stays on top while colouring.
  await expect(page.getByTestId("drawing-layer").locator("path")).toHaveCount(1);

  await page.reload();
  await expect(pressed(page, "How to colour")).toHaveText("Guided");
  await expect(page.getByTestId("drawing-layer").locator("path")).toHaveCount(1);

  // Back to tracing: the tracing is still there.
  await steps(page).getByRole("button", { name: /Trace/ }).click();
  await expect(page.getByTestId("trace-progress")).not.toHaveText("0% traced");
});

test("skip to colouring, then switch to free colouring", async ({ page }) => {
  await page.getByRole("button", { name: "Skip to colouring" }).click();
  await expect(pressed(page, "How to colour")).toHaveText("Guided");
  await page
    .getByRole("group", { name: "How to colour" })
    .getByRole("button", { name: "Free" })
    .click();
  await expect(page.getByRole("radio", { name: "Eraser" })).toBeVisible();
  // The skip is remembered: tomorrow opens on colouring.
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem("mandala:v1:prefs")!).draw),
  ).toBe("skip");
});

test("everything fits on one screen at every step", async ({ page }) => {
  const fits = () =>
    page.evaluate(() => ({
      y: document.documentElement.scrollHeight - innerHeight,
      x: document.documentElement.scrollWidth - innerWidth,
    }));
  expect(await fits()).toEqual({ x: 0, y: 0 });
  await page.getByRole("button", { name: "Skip to colouring" }).click();
  expect(await fits()).toEqual({ x: 0, y: 0 });
  await page
    .getByRole("group", { name: "How to colour" })
    .getByRole("button", { name: "Free" })
    .click();
  expect(await fits()).toEqual({ x: 0, y: 0 });
});
