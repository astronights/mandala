/**
 * Your own colours, picked with two sliders (colour and light) in OKLCH.
 * "Soft tones" keeps chroma low and lightness gentle, so a picked colour
 * always sits well with the day's palette; "Any colour" opens the full range.
 */

export type ColourRange = "soft" | "any";

export const RANGES: Record<ColourRange, { chroma: number; lMin: number; lMax: number }> = {
  soft: { chroma: 0.09, lMin: 0.58, lMax: 0.93 },
  any: { chroma: 0.22, lMin: 0.3, lMax: 0.96 },
};

export const MAX_RECENT = 3;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** hue 0–360, light 0–100 → an `oklch(...)` CSS colour. */
export function ownColour(range: ColourRange, hue: number, light: number): string {
  const r = RANGES[range];
  const h = ((Math.round(hue) % 360) + 360) % 360;
  const t = Math.min(100, Math.max(0, light)) / 100;
  return `oklch(${r3(r.lMin + (r.lMax - r.lMin) * t)} ${r.chroma} ${h})`;
}

/** Only colours this picker could have made are accepted from storage. */
export function isOwnColour(v: unknown): v is string {
  return typeof v === "string" && /^oklch\((0?\.\d{1,3}|1) 0?\.\d{1,3} \d{1,3}\)$/.test(v);
}

/** Newest first, no repeats, at most MAX_RECENT. */
export function addRecent(recent: string[], colour: string): string[] {
  return [colour, ...recent.filter((c) => c !== colour)].slice(0, MAX_RECENT);
}

/** A gradient through every hue, for the colour slider's track. */
export function hueTrack(range: ColourRange): string {
  const r = RANGES[range];
  const l = r3((r.lMin + r.lMax) / 2);
  const stops = [];
  for (let h = 0; h <= 360; h += 30) stops.push(`oklch(${l} ${r.chroma} ${h})`);
  return `linear-gradient(90deg, ${stops.join(", ")})`;
}

export function lightTrack(range: ColourRange, hue: number): string {
  return `linear-gradient(90deg, ${ownColour(range, hue, 0)}, ${ownColour(range, hue, 100)})`;
}
