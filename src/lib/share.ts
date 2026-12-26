import { addDays, mandalaNumber, VIEW_RADIUS, type Mandala } from "./mandala";
import { loadDone } from "./storage/progress";

/**
 * Sharing a finished day: a card with today's mandala, its number and your
 * streak, plus a short line of text and the link. Everything is worked out
 * on the device; nothing is sent anywhere until the person shares it.
 */

/** Days in a row finished, ending on `date` (0 if `date` isn't finished). */
export function streak(date: string, max = 3650): number {
  const done = (d: string) => !!(loadDone(d, "guided") || loadDone(d, "free"));
  let n = 0;
  for (let d = date; n < max && done(d); d = addDays(d, -1)) n++;
  return n;
}

/** The line that goes with the card, e.g. "Mandala No. 38 🪷 traced and coloured · 🔥 5 days". */
export function shareText(date: string, days: number): string {
  const number = mandalaNumber(date);
  const name = number ? `Mandala No. ${number}` : "Today's mandala";
  const run = days >= 2 ? ` · 🔥 ${days} days` : "";
  return `${name} 🪷 traced and coloured${run}`;
}

const CARD_W = 1080;
const CARD_H = 1350;
const PAPER = "#f6f2ea";
const INK = "#2f2c27";
const MUTED = "#8a8275";

const escapeXml = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The card as an SVG document: today's mandala in its colours, with its number and your streak. */
export function cardSvg(m: Mandala, days: number, dateLabel: string): string {
  const shapes = new Map(m.shapes.map((s) => [s.id, s.d]));
  const fill = (group: string) => m.palette.colours[m.suggested[group]]?.css ?? PAPER;
  const pieces = m.regions
    .map(
      (r) =>
        `<path d="${shapes.get(r.shape)}"${r.rotate ? ` transform="rotate(${r.rotate})"` : ""} fill="${fill(r.group)}"/>`,
    )
    .join("");
  const number = mandalaNumber(m.date);
  const size = 900; // the mandala's width on the card
  const scale = size / (2 * VIEW_RADIUS);
  const title = number ? `Mandala No. ${number}` : "Today’s mandala";
  const sub = days >= 2 ? `${dateLabel} · ${days} days in a row` : dateLabel;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">
<rect width="${CARD_W}" height="${CARD_H}" fill="${PAPER}"/>
<g transform="translate(${CARD_W / 2} ${90 + size / 2}) scale(${scale}) rotate(-90)" stroke="${INK}" stroke-width="2.6" stroke-linejoin="round">${pieces}</g>
<text x="${CARD_W / 2}" y="${CARD_H - 210}" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="68" fill="${INK}">${escapeXml(title)}</text>
<text x="${CARD_W / 2}" y="${CARD_H - 140}" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, sans-serif" font-size="34" fill="${MUTED}">${escapeXml(sub)}</text>
</svg>`;
}

/** Renders the card to a PNG, or null where the browser can't (no canvas). */
export async function cardPng(svg: string): Promise<Blob | null> {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("card image failed to load"));
      img.src = url;
    });
    ctx.drawImage(img, 0, 0, CARD_W, CARD_H);
    return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export type ShareResult = "shared" | "copied" | "cancelled" | "failed";

/**
 * Shares the day: the card image with the text and link through the
 * phone's share sheet; just the text and link where images can't be
 * shared; or copies them where there's no share sheet (most computers).
 */
export async function shareDay(m: Mandala, url: string, dateLabel: string): Promise<ShareResult> {
  const days = streak(m.date);
  const text = shareText(m.date, days);
  const nav = typeof navigator === "undefined" ? undefined : navigator;
  const isCancel = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

  if (nav?.share) {
    try {
      const png = await cardPng(cardSvg(m, days, dateLabel));
      const number = mandalaNumber(m.date);
      const files = png
        ? [new File([png], `mandala-${number ?? m.date}.png`, { type: "image/png" })]
        : [];
      if (files.length && nav.canShare?.({ files })) {
        await nav.share({ files, text: `${text}\n${url}` });
      } else {
        await nav.share({ text, url });
      }
      return "shared";
    } catch (e) {
      if (isCancel(e)) return "cancelled";
      // Fall through to copying.
    }
  }
  try {
    await nav?.clipboard?.writeText(`${text}\n${url}`);
    return nav?.clipboard ? "copied" : "failed";
  } catch {
    return "failed";
  }
}
