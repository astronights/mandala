import { expect, test } from "@playwright/test";
import { returningPlayer } from "./helpers";

test("guided colouring: one swipe colours the glowing pieces it passes, and undoes as one", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "touch swipes");
  await returningPlayer(page, { draw: "skip", colour: "guided" });
  await page.route("/api/play", (route) => route.fulfill({ status: 204 }));
  await page.goto("/");
  const art = page.getByTestId("zoom-pan");
  await expect(art).toBeVisible();
  const box = (await art.boundingBox())!;
  const filled = () => page.locator("path[data-index][fill^='oklch']").count();
  const before = await filled();

  // A slow zigzag across the mandala, one finger, never lifted.
  const cdp = await page.context().newCDPSession(page);
  const pts: { x: number; y: number }[] = [];
  for (let row = 0; row < 8; row++) {
    const y = box.y + box.height * (0.2 + row * 0.08);
    for (let i = 0; i <= 12; i++) {
      const t = row % 2 ? 1 - i / 12 : i / 12;
      pts.push({ x: box.x + box.width * (0.2 + t * 0.6), y });
    }
  }
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", p?: { x: number; y: number }) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ ...p, id: 0 }] : [] });
  await touch("touchStart", pts[0]);
  for (const p of pts.slice(1)) await touch("touchMove", p);
  await touch("touchEnd");

  await expect.poll(filled).toBeGreaterThan(before);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(filled).toBe(before);
});
