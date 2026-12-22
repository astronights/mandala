import { expect, test, type Page } from "@playwright/test";
import { returningPlayer } from "./helpers";

const art = (page: Page) => page.getByTestId("zoom-pan");

async function drawLoop(page: Page, touch: boolean) {
  const box = (await art(page).boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height * 0.22;
  const pts: { x: number; y: number }[] = [];
  for (let t = 0; t <= 1.0001; t += 0.04) {
    const a = t * 2 * Math.PI;
    pts.push({ x: cx + Math.sin(a) * box.width * 0.07, y: cy + Math.cos(a) * box.height * 0.09 });
  }
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ ...pts[0], id: 0 }],
    });
    for (const p of pts.slice(1)) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ ...p, id: 0 }],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else {
    await page.mouse.move(pts[0].x, pts[0].y);
    await page.mouse.down();
    for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y);
    await page.mouse.up();
  }
  await page.waitForTimeout(200);
  // The centre is open background: the loop and its mirrored copies circle round it.
  return { inside: { x: cx, y: cy }, outside: { x: cx, y: box.y + box.height / 2 } };
}

async function tap(page: Page, p: { x: number; y: number }, touch: boolean) {
  if (touch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}

test("free drawing: your own colour, a fill inside a closed shape, carried into colouring", async ({
  page,
  isMobile,
}) => {
  await returningPlayer(page, { draw: "free", colour: "free" });
  await page.route("/api/play", (route) => route.fulfill({ status: 204 }));
  await page.goto("/");
  await expect(page.getByTestId("draw-surface")).toBeVisible();

  const { inside, outside } = await drawLoop(page, isMobile);
  await expect(page.getByTestId("stroke-count")).toHaveText("1 stroke");

  // The "+" is always in view, even when the palette scrolls.
  const plus = page.getByRole("button", { name: "Pick your own colour" });
  const plusBox = (await plus.boundingBox())!;
  expect(plusBox.x + plusBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await plus.click();
  await page.getByRole("slider", { name: "Colour" }).fill("140");
  await page.getByRole("button", { name: "Use this colour" }).click();
  await expect(page.getByRole("radio", { name: /^Your colour oklch/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );

  await page.getByRole("button", { name: "Fill" }).click();
  await tap(page, outside, isMobile);
  await expect(page.getByText(/isn’t closed yet/)).toBeVisible();
  await expect(page.getByTestId("fills")).toHaveCount(0);

  await tap(page, inside, isMobile);
  await expect(page.getByTestId("fills")).toHaveCount(1);

  await page.reload();
  await expect(page.getByTestId("fills")).toHaveCount(1);

  await page.getByRole("button", { name: "Colour it →" }).click();
  await expect(page.getByTestId("drawing-layer").getByTestId("fills")).toHaveCount(1);
  // See-through, so the colouring shows inside filled shapes.
  await expect(page.getByTestId("fills-layer")).toHaveAttribute("opacity", "0.45");
  // Today's own colour is in the colouring palette too.
  await expect(page.getByRole("radio", { name: /^Your colour oklch/ })).toHaveCount(1);
});
