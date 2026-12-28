/*
 * The drawing view: pure math, no DOM (laws Z02 to Z04, issue #143).
 * A view is the svg viewBox rectangle { x, y, w, h }, so its y is minus the glyph top. z is Fit width over view width.
 */
export type View = { x: number; y: number; w: number; h: number };

export const Z_MIN = 0.5;
export const Z_MAX = 64;

const clamp = (z: number) => Math.min(Z_MAX, Math.max(Z_MIN, z));

/** The glyph box (font units, y up) grown on one axis to `aspect` (width over height), centred, as a viewBox rectangle. */
export function fitView(box: View, aspect: number): View {
  const cx = box.x + box.w / 2, cy = -(box.y + box.h / 2);
  const w = Math.max(box.w, box.h * aspect), h = w / aspect;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** z: 1 at Fit, 2 when the view is half as wide. */
export const zoomLevel = (view: View, fit: View) => fit.w / view.w;

/** Zooms by `factor` (clamped to 0.5..64) keeping the point under the pointer at fractions (fx, fy) of the area fixed. */
export function zoomAt(view: View, factor: number, fx: number, fy: number, fit: View): View {
  const z = clamp(zoomLevel(view, fit) * factor);
  const w = fit.w / z, h = w * (view.h / view.w);
  return { x: view.x + fx * view.w - fx * w, y: view.y + fy * view.h - fy * h, w, h };
}

/** Moves the view opposite to a pointer drag of (dxPx, dyPx) in an area of the given size, so the glyph follows the pointer. */
export function panBy(view: View, dxPx: number, dyPx: number, areaWidthPx: number, areaHeightPx: number): View {
  return { ...view, x: view.x - dxPx * (view.w / areaWidthPx), y: view.y - dyPx * (view.h / areaHeightPx) };
}

/** The same centre and scale (glyph units per pixel) when the area changes from `oldArea` to `newArea` (px). */
export function resizeView(view: View, oldArea: { w: number; h: number }, newArea: { w: number; h: number }): View {
  const w = view.w * (newArea.w / oldArea.w), h = view.h * (newArea.h / oldArea.h);
  return { x: view.x + view.w / 2 - w / 2, y: view.y + view.h / 2 - h / 2, w, h };
}
