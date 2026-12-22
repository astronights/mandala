import type { Point } from "./draw";

/** A pointer position on screen, in the SVG's view coordinates. */
export function screenToView(svg: SVGSVGElement, clientX: number, clientY: number): Point | null {
  const ctm = svg.getScreenCTM();
  if (!ctm) return null;
  const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
  return [p.x, p.y];
}

/** View units per screen pixel. */
export function screenUnitsPerPx(svg: SVGSVGElement): number {
  const a = svg.getScreenCTM()?.a;
  return a ? 1 / a : 1;
}
