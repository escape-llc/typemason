// Shared jsdom harness for the zoom tests (issue #143). Not a test file.
//
// ASSUMPTION (stated once, relied on by every zoom test): the drawing area is 1000 x 500 client px with its top-left at client
// (10, 20). jsdom has no layout, so every element reports that rect, clientWidth/Height and offsetWidth/Height, and a
// ResizeObserver stub reports it too (and re-reports when `resizeArea` is called). Whatever the implementation measures (the area, the
// svg, a ResizeObserver entry or getBoundingClientRect), it reads 1000 x 500 and Fit has aspect 2.
import { act } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";

export const AREA = { left: 10, top: 20, w: 1000, h: 500 };
const cur = { w: AREA.w, h: AREA.h };
type Obs = { cb: ResizeObserverCallback; targets: Element[] };
let observers: Obs[] = [];

const rect = () => ({ left: AREA.left, top: AREA.top, width: cur.w, height: cur.h, right: AREA.left + cur.w, bottom: AREA.top + cur.h, x: AREA.left, y: AREA.top, toJSON() {} }) as DOMRect;
const saved: [object, string, PropertyDescriptor | undefined][] = [];
const def = (o: object, k: string, d: PropertyDescriptor) => { saved.push([o, k, Object.getOwnPropertyDescriptor(o, k)]); Object.defineProperty(o, k, { configurable: true, ...d }); };

export function installArea() {
  beforeEach(() => {
    cur.w = AREA.w; cur.h = AREA.h; observers = [];
    if (!("PointerEvent" in window)) {
      class PE extends MouseEvent {
        pointerId: number;
        constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
      }
      (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
    }
    def(Element.prototype, "getBoundingClientRect", { value: rect, writable: true });
    def(Element.prototype, "clientWidth", { get: () => cur.w });
    def(Element.prototype, "clientHeight", { get: () => cur.h });
    def(HTMLElement.prototype, "offsetWidth", { get: () => cur.w });
    def(HTMLElement.prototype, "offsetHeight", { get: () => cur.h });
    def(window, "ResizeObserver", {
      writable: true,
      value: class {
        o: Obs;
        constructor(cb: ResizeObserverCallback) { this.o = { cb, targets: [] }; observers.push(this.o); }
        observe(t: Element) {
          this.o.targets.push(t);
          this.o.cb([{ target: t, contentRect: { width: cur.w, height: cur.h, left: 0, top: 0, right: cur.w, bottom: cur.h, x: 0, y: 0 } } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
        }
        unobserve() {} disconnect() {}
      },
    });
  });
  afterEach(() => {
    for (const [o, k, d] of saved.reverse()) { if (d) Object.defineProperty(o, k, d); else delete (o as Record<string, unknown>)[k]; }
    saved.length = 0;
  });
}

/** The drawing area becomes w x h px: every measurement changes and every observer is told. */
export function resizeArea(w: number, h: number) {
  cur.w = w; cur.h = h;
  act(() => {
    for (const o of observers) o.cb(o.targets.map((target) => ({ target, contentRect: { width: w, height: h, left: 0, top: 0, right: w, bottom: h, x: 0, y: 0 } }) as unknown as ResizeObserverEntry), {} as ResizeObserver);
    window.dispatchEvent(new Event("resize"));
  });
}

export type VB = { x: number; y: number; w: number; h: number };
export const vbOf = (svg: Element): VB => { const [x, y, w, h] = svg.getAttribute("viewBox")!.split(/[\s,]+/).map(Number) as [number, number, number, number]; return { x, y, w, h }; };
/** Client point at fractions (fx, fy) of the area from its top-left. */
export const at = (fx: number, fy: number) => ({ clientX: AREA.left + fx * cur.w, clientY: AREA.top + fy * cur.h });
/** Client point of a glyph point (font units, y up) under the svg's current viewBox. */
export const clientOf = (svg: Element, gx: number, gy: number) => { const v = vbOf(svg); return { clientX: AREA.left + ((gx - v.x) / v.w) * cur.w, clientY: AREA.top + ((-gy - v.y) / v.h) * cur.h }; };
/** The glyph point under a client point under the svg's current viewBox. */
export const glyphOf = (svg: Element, clientX: number, clientY: number) => { const v = vbOf(svg); return { x: v.x + ((clientX - AREA.left) / cur.w) * v.w, y: -(v.y + ((clientY - AREA.top) / cur.h) * v.h) }; };

/** A real, cancelable WheelEvent dispatched on `target`; returns it so the caller can read defaultPrevented. */
export function wheel(target: Element, init: WheelEventInit): WheelEvent {
  const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
  act(() => { target.dispatchEvent(e); });
  return e;
}

export const near = (a: VB, b: VB, digits = 6) => {
  for (const k of ["x", "y", "w", "h"] as const) { if (Math.abs(a[k] - b[k]) >= 10 ** -digits * 5) throw new Error(`view ${JSON.stringify(a)} is not ${JSON.stringify(b)} (${k})`); }
};

/** Always-supported storage for the side-panel tests. */
export function memoryStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); }, m };
}
