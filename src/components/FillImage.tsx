"use client";

import { useEffect, useState } from "react";
import type { Fill, Stroke } from "@/lib/draw";
import { paintFills, SIZE } from "@/lib/fill";

/** CSS colour → [r, g, b], via a 1×1 canvas (the browser knows oklch). */
function toRgb(css: string): [number, number, number] | null {
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    const ctx = c.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = css;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return [r, g, b];
  } catch {
    return null;
  }
}

/**
 * Paint-bucket fills, flooded from their seeds and drawn as one image under
 * the strokes. Rendered after layout, so tapping never waits on it.
 */
export function FillImage({
  fills,
  strokes,
  colours,
}: {
  fills: Fill[];
  strokes: Stroke[];
  /** CSS colour per colour index. */
  colours: string[];
}) {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!fills.length) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUrl(null);
      return;
    }
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const ctx = canvas.getContext?.("2d");
    if (!ctx) return;
    const cache = new Map<number, [number, number, number] | null>();
    const rgb = (i: number) => {
      if (!cache.has(i)) cache.set(i, colours[i] ? toRgb(colours[i]) : null);
      return cache.get(i)!;
    };
    const pixels = paintFills(fills, strokes, rgb);
    if (!pixels) return;
    ctx.putImageData(new ImageData(pixels, SIZE, SIZE), 0, 0);
    setUrl(canvas.toDataURL());
  }, [fills, strokes, colours]);

  if (!url) return null;
  return (
    <image
      href={url}
      x={-500}
      y={-500}
      width={1000}
      height={1000}
      preserveAspectRatio="none"
      pointerEvents="none"
      data-testid="fills"
    />
  );
}
