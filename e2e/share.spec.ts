import { expect, test } from "@playwright/test";
import { returningPlayer } from "./helpers";

test("sharing a finished day sends the card image, the line and the link", async ({ page }) => {
  // Stand in for the phone's share sheet, keeping what it was given.
  await page.addInitScript(() => {
    const w = window as unknown as { shared: unknown[] };
    w.shared = [];
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async (data: { files?: File[]; text?: string }) => {
        const file = data.files?.[0];
        w.shared.push({
          text: data.text,
          name: file?.name,
          type: file?.type,
          size: file?.size,
          png: file ? Array.from(new Uint8Array(await file.slice(1, 4).arrayBuffer())) : null,
        });
      },
    });
  });
  await page.route("/api/play", (route) => route.fulfill({ status: 204 }));
  await returningPlayer(page, { draw: "skip" });
  await page.goto("/");
  await expect(page.locator("main svg path[data-index]").first()).toBeVisible();
  // Colour one glowing piece and finish.
  const at = await page.evaluate(() => {
    for (const p of document.querySelectorAll<SVGPathElement>("main svg path[data-index]")) {
      if (!p.getAttribute("fill")?.startsWith("color-mix")) continue;
      const r = p.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      if (r.width > 8 && document.elementFromPoint(x, y) === p) return { x, y };
    }
    return null;
  });
  await page.mouse.click(at!.x, at!.y);
  await page.getByRole("button", { name: "I’m done" }).click();

  await page.getByRole("button", { name: "Share" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { shared: unknown[] }).shared.length))
    .toBe(1);
  const [shared] = await page.evaluate(
    () => (window as unknown as { shared: Record<string, unknown>[] }).shared,
  );
  expect(shared.text).toMatch(/^Mandala No\. \d+ 🪷 traced and coloured\nhttp/);
  expect(shared.name).toMatch(/^mandala-\d+\.png$/);
  expect(shared.type).toBe("image/png");
  expect(Number(shared.size)).toBeGreaterThan(20_000); // a real picture, not a blank
  expect(shared.png).toEqual([0x50, 0x4e, 0x47]); // "PNG"
});
