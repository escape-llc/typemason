import { beforeAll, describe, expect, it } from "vitest";

/*
 * Laws Z02, Z03 (clamping, zoom around the pointer), Z04 (pan): the pure view math, issue #143. Expected values are hand arithmetic.
 * Written from the contract only. A view is the svg viewBox: { x, y, w, h } with y the viewBox y (= minus the glyph top), so
 * pan and zoom need no knowledge of the flip, and the contract's "px x units-per-px" rule is applied to the viewBox.
 * Fit used below: { x: 0, y: 0, w: 1000, h: 500 } (area 1000 x 500 px, so 1 unit per px at Fit).
 *
 * READINGS: (1) fitView's box is in glyph units (y up) and returns a viewBox; every fitView case uses a box centred on y = 0 so the
 * flip does not matter here (the flip is tested through the components, which read the real viewBox). (2) resizeView (second
 * arbiter ruling) keeps the centre and the scale: w x newW/oldW, h x newH/oldH (the old note that follows is superseded) (z is
 * defined by width) and takes h = w / aspect.
 */

type V = { x: number; y: number; w: number; h: number };
interface Zoom {
  fitView(box: V, aspect: number): V;
  zoomAt(view: V, factor: number, fx: number, fy: number, fit: V): V;
  panBy(view: V, dxPx: number, dyPx: number, areaWidthPx: number, areaHeightPx: number): V;
  zoomLevel(view: V, fit: V): number;
  resizeView(view: V, oldArea: { w: number; h: number }, newArea: { w: number; h: number }): V;
}
let Z: Zoom;
beforeAll(async () => { const p = "./zoom.ts"; Z = (await import(/* @vite-ignore */ p)) as unknown as Zoom; });

const FIT: V = { x: 0, y: 0, w: 1000, h: 500 };
const same = (a: V, b: V) => { for (const k of ["x", "y", "w", "h"] as const) expect(a[k], k).toBeCloseTo(b[k], 6); };

describe("Z02 fitView: the glyph box grown on one axis to the aspect, centred", () => {
  it("a box wider than the aspect grows in height (aspect 2, box 800 x 300 centred on y 0 -> 800 x 400)", () => {
    // 800 / 300 = 2.67 > 2, so h = 800 / 2 = 400; centre (300, 0) stays: x -100 (unchanged), y = 0 - 200.
    same(Z.fitView({ x: -100, y: -150, w: 800, h: 300 }, 2), { x: -100, y: -200, w: 800, h: 400 });
  });
  it("a box taller than the aspect grows in width (aspect 2, box 200 x 200 -> 400 x 200, centre x stays 100)", () => {
    // 200 / 200 = 1 < 2, so w = 200 * 2 = 400; centre x = 0 + 100 = 100 -> x = 100 - 200 = -100.
    same(Z.fitView({ x: 0, y: -100, w: 200, h: 200 }, 2), { x: -100, y: -100, w: 400, h: 200 });
  });
  it("a box with exactly the aspect is unchanged", () => {
    same(Z.fitView({ x: 5, y: -50, w: 400, h: 100 }, 4), { x: 5, y: -50, w: 400, h: 100 });
  });
  it("the result always has the asked aspect", () => {
    for (const a of [0.5, 1, 1.7, 3]) { const v = Z.fitView({ x: -100, y: -150, w: 800, h: 300 }, a); expect(v.w / v.h).toBeCloseTo(a, 9); }
  });
});

describe("Z03 zoomAt keeps the glyph point under the pointer fixed", () => {
  it("factor 2 at the centre: half the size, same centre", () => {
    // w 500, h 250; centre (500, 250) -> x = 500 - 250, y = 250 - 125.
    same(Z.zoomAt(FIT, 2, 0.5, 0.5, FIT), { x: 250, y: 125, w: 500, h: 250 });
  });
  it("factor 2 at the four corners: that corner stays", () => {
    same(Z.zoomAt(FIT, 2, 0, 0, FIT), { x: 0, y: 0, w: 500, h: 250 });
    same(Z.zoomAt(FIT, 2, 1, 0, FIT), { x: 500, y: 0, w: 500, h: 250 });
    same(Z.zoomAt(FIT, 2, 0, 1, FIT), { x: 0, y: 250, w: 500, h: 250 });
    same(Z.zoomAt(FIT, 2, 1, 1, FIT), { x: 500, y: 250, w: 500, h: 250 });
  });
  it("factor < 1 zooms out around the pointer (0.5 at (0.25, 0.75))", () => {
    // pointer point (250, 375); w 2000, h 1000; x = 250 - 0.25 * 2000 = -250; y = 375 - 0.75 * 1000 = -375.
    same(Z.zoomAt(FIT, 0.5, 0.25, 0.75, FIT), { x: -250, y: -375, w: 2000, h: 1000 });
  });
  it("works on a view that is not Fit, and the pointer's point is unchanged", () => {
    const v: V = { x: 250, y: 125, w: 500, h: 250 };
    // pointer (0.4, 0.2): point (450, 175). factor 1.25: w 400, h 200; x = 450 - 160 = 290; y = 175 - 40 = 135.
    const r = Z.zoomAt(v, 1.25, 0.4, 0.2, FIT);
    same(r, { x: 290, y: 135, w: 400, h: 200 });
    expect(r.x + 0.4 * r.w).toBeCloseTo(v.x + 0.4 * v.w, 9);
    expect(r.y + 0.2 * r.h).toBeCloseTo(v.y + 0.2 * v.h, 9);
  });
  it("keeps the aspect of the view", () => {
    const r = Z.zoomAt(FIT, 3.3, 0.3, 0.6, FIT);
    expect(r.w / r.h).toBeCloseTo(2, 9);
  });
});

describe("Z02/Z03 clamping at z 0.5 and 64, still around the pointer", () => {
  it("zooming in past 64 stops at 64 (w = 1000 / 64 = 15.625) around (0.2, 0.4)", () => {
    // pointer point (200, 200); h 7.8125; x = 200 - 0.2 * 15.625 = 196.875; y = 200 - 0.4 * 7.8125 = 196.875.
    same(Z.zoomAt(FIT, 1000, 0.2, 0.4, FIT), { x: 196.875, y: 196.875, w: 15.625, h: 7.8125 });
  });
  it("zooming out past 0.5 stops at 0.5 (w = 2000) around (0.2, 0.4)", () => {
    // pointer point (200, 200); h 1000; x = 200 - 0.2 * 2000 = -200; y = 200 - 0.4 * 1000 = -200.
    same(Z.zoomAt(FIT, 0.001, 0.2, 0.4, FIT), { x: -200, y: -200, w: 2000, h: 1000 });
  });
  it("at the limit a further push in the same direction changes nothing", () => {
    const lo = Z.zoomAt(FIT, 0.001, 0.5, 0.5, FIT);
    same(lo, { x: -500, y: -250, w: 2000, h: 1000 });
    same(Z.zoomAt(lo, 0.5, 0.5, 0.5, FIT), lo);
    const hi = Z.zoomAt(FIT, 100, 0.5, 0.5, FIT);
    same(hi, { x: 492.1875, y: 246.09375, w: 15.625, h: 7.8125 });
    same(Z.zoomAt(hi, 2, 0.5, 0.5, FIT), hi);
  });
  it("a step that would cross the limit lands exactly on it (z 32 x 4 -> 64)", () => {
    const v: V = { x: 0, y: 0, w: 1000 / 32, h: 500 / 32 };
    expect(Z.zoomLevel(Z.zoomAt(v, 4, 0.5, 0.5, FIT), FIT)).toBeCloseTo(64, 9);
  });
});

describe("Z04 panBy moves by px x units-per-px in both axes (the glyph follows the pointer)", () => {
  it("at Fit, 1 unit per px: a drag of (+100, +50) px moves the view by (-100, -50)", () => {
    same(Z.panBy(FIT, 100, 50, 1000, 500), { x: -100, y: -50, w: 1000, h: 500 });
  });
  it("zoomed in 2x: 0.5 units per px", () => {
    // view w 500 over 1000 px = 0.5; h 250 over 500 px = 0.5. x = 250 - 100 * 0.5, y = 125 - 50 * 0.5.
    same(Z.panBy({ x: 250, y: 125, w: 500, h: 250 }, 100, 50, 1000, 500), { x: 200, y: 100, w: 500, h: 250 });
  });
  it("each axis uses its own scale (area 500 x 500 against a 1000 x 500 view: 2 and 1)", () => {
    same(Z.panBy(FIT, 100, 50, 500, 500), { x: -200, y: -50, w: 1000, h: 500 });
  });
  it("moving the pointer left and up moves the view right and down", () => {
    same(Z.panBy(FIT, -40, -20, 1000, 500), { x: 40, y: 20, w: 1000, h: 500 });
  });
  it("a zero pan changes nothing", () => { same(Z.panBy(FIT, 0, 0, 1000, 500), FIT); });
});

describe("Z02 zoomLevel", () => {
  it("is Fit width / view width", () => {
    expect(Z.zoomLevel(FIT, FIT)).toBeCloseTo(1, 9);
    expect(Z.zoomLevel({ x: 0, y: 0, w: 400, h: 200 }, FIT)).toBeCloseTo(2.5, 9);
    expect(Z.zoomLevel({ x: 0, y: 0, w: 2000, h: 1000 }, FIT)).toBeCloseTo(0.5, 9);
  });
});

describe("Z02 resizeView keeps the centre and the scale (glyph units per px)", () => {
  const v: V = { x: 250, y: 125, w: 500, h: 250 }; // centre (500, 250); 0.5 units per px in a 1000 x 500 area
  const old = { w: 1000, h: 500 };
  it("1000x500 -> 1500x500: w grows by 1.5 (750), h stays 250, centre kept: x = 500 - 375", () => {
    same(Z.resizeView(v, old, { w: 1500, h: 500 }), { x: 125, y: 125, w: 750, h: 250 });
  });
  it("1000x500 -> 500x500: w halves (250), h stays 250: x = 500 - 125", () => {
    same(Z.resizeView(v, old, { w: 500, h: 500 }), { x: 375, y: 125, w: 250, h: 250 });
  });
  it("1000x500 -> 1000x1000: h doubles (500), y = 250 - 250", () => {
    same(Z.resizeView(v, old, { w: 1000, h: 1000 }), { x: 250, y: 0, w: 500, h: 500 });
  });
  it("the scale is unchanged: units per px is the same on both axes before and after", () => {
    const r = Z.resizeView(v, old, { w: 1500, h: 700 });
    expect(r.w / 1500).toBeCloseTo(v.w / 1000, 9);
    expect(r.h / 700).toBeCloseTo(v.h / 500, 9);
    expect(r.x + r.w / 2).toBeCloseTo(500, 9);
    expect(r.y + r.h / 2).toBeCloseTo(250, 9);
  });
  it("the same area changes nothing", () => { same(Z.resizeView(v, old, old), v); });
});
