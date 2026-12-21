// Stage 3: turn a Skeleton into closed outlines. SPEC section 6. Pure: numbers in, numbers out.
// Nothing is subdivided; the number of segments depends only on the knot count and the stroke kind.
import type { Contour, Diagnostic, Outline, Point, Segment, Shape, Skeleton, Source, Stroke } from "./contracts.ts";

const DEG = Math.PI / 180;
const PARALLEL = 1e-9;
const HORIZONTAL = 1e-3;

function where(item: Stroke | Shape, glyph: string): Pick<Diagnostic, "span" | "doc" | "path" | "text"> {
  const s: Source | undefined = item.source;
  if (s) return { span: s.span, doc: s.doc, path: s.path, text: s.text };
  return { span: { file: "", line: 1, col: 1, endLine: 1, endCol: 1 }, doc: `Skeleton/${glyph}`, path: item.id, text: "" };
}

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Point, k: number): Point => [a[0] * k, a[1] * k];
const cross = (a: Point, b: Point): number => a[0] * b[1] - a[1] * b[0];
const dist = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
const unit = (dir: number): Point => [Math.cos(dir * DEG), Math.sin(dir * DEG)];

/** One curve segment P -> Q with unit tangents tP, tQ (along travel). SPEC 6 handle rule. */
function curve(P: Point, Q: Point, tP: Point, tQ: Point, tension: number): Segment {
  const d = dist(P, Q);
  if (d === 0) return { type: "curve", c1: P, c2: Q, to: Q };
  let h1 = d / 3, h2 = d / 3;
  const den = cross(tP, tQ);
  if (Math.abs(den) >= PARALLEL) {
    // P + t*tP = Q - s*tQ
    const pq = sub(Q, P);
    const t = cross(pq, tQ) / den;
    const s = cross(tP, pq) / den;
    if (t > 0 && s > 0) {
      h1 = Math.min(tension * t, d);
      h2 = Math.min(tension * s, d);
    }
  }
  return { type: "curve", c1: add(P, mul(tP, h1)), c2: sub(Q, mul(tQ, h2)), to: Q };
}

function area(start: Point, segs: Segment[]): number {
  let a = 0, p = start;
  for (const s of segs) { a += cross(p, s.to); p = s.to; }
  return a / 2;
}

/** Side point of a knot: sign -1 is right of travel (dir - 90), +1 is left (dir + 90). */
function side(k: Stroke["knots"][number], sign: 1 | -1): Point {
  return add(k.at, mul(unit(k.dir + 90 * sign), k.width / 2));
}

/** Slide a side point along the knot direction until it reaches the knot's y. */
function flatten(p: Point, k: Stroke["knots"][number]): Point {
  const s = Math.sin(k.dir * DEG);
  const t = (k.at[1] - p[1]) / s;
  return [p[0] + t * Math.cos(k.dir * DEG), k.at[1]];
}

function openStroke(s: Stroke, glyph: string, errors: Diagnostic[]): Contour | undefined {
  const ks = s.knots;
  const n = ks.length;
  if (n < 2) {
    errors.push({ severity: "error", ...where(s, glyph), message: `stroke ${s.id}: needs at least 2 knots, found ${n}` });
    return undefined;
  }
  let bad = false;
  if (s.cut === "flat") {
    for (const [label, k] of [["start", ks[0]!], ["end", ks[n - 1]!]] as const) {
      if (Math.abs(Math.sin(k.dir * DEG)) < HORIZONTAL) {
        bad = true;
        errors.push({
          severity: "error", ...where(s, glyph),
          message: `stroke ${s.id}: cut: flat needs a stroke that is not horizontal at its end; the ${label} knot has dir ${k.dir}`,
        });
      }
    }
  }
  if (bad) return undefined;
  const flat = s.cut === "flat";
  const R = ks.map((k, i) => (flat && (i === 0 || i === n - 1) ? flatten(side(k, -1), k) : side(k, -1)));
  const L = ks.map((k, i) => (flat && (i === 0 || i === n - 1) ? flatten(side(k, 1), k) : side(k, 1)));
  const segs: Segment[] = [];
  const isCurve = s.geometry === "curve";
  const seg = (P: Point, Q: Point, tP: Point, tQ: Point): Segment =>
    isCurve ? curve(P, Q, tP, tQ, s.tension) : { type: "line", to: Q };
  for (let i = 0; i < n - 1; i++) segs.push(seg(R[i]!, R[i + 1]!, unit(ks[i]!.dir), unit(ks[i + 1]!.dir)));
  segs.push({ type: "line", to: L[n - 1]! });
  for (let i = n - 1; i > 0; i--) segs.push(seg(L[i]!, L[i - 1]!, mul(unit(ks[i]!.dir), -1), mul(unit(ks[i - 1]!.dir), -1)));
  segs.push({ type: "line", to: R[0]! });
  return { id: s.id, start: R[0]!, segments: segs };
}

function ring(s: Stroke, glyph: string, errors: Diagnostic[]): Contour[] | undefined {
  const ks = s.knots;
  const n = ks.length;
  if (n < 3) {
    errors.push({ severity: "error", ...where(s, glyph), message: `ring ${s.id}: needs at least 3 knots, found ${n}` });
    return undefined;
  }
  const R = ks.map((k) => side(k, -1));
  const outer: Segment[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    outer.push(curve(R[i]!, R[j]!, unit(ks[i]!.dir), unit(ks[j]!.dir), s.tension));
  }
  // counter: left-of-travel points in reverse order starting from the first knot (top, right, bottom, left)
  const order = [0, ...Array.from({ length: n - 1 }, (_, i) => n - 1 - i)];
  const L = order.map((i) => side(ks[i]!, 1));
  const rev = order.map((i) => mul(unit(ks[i]!.dir), -1));
  const inner: Segment[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    inner.push(curve(L[i]!, L[j]!, rev[i]!, rev[j]!, s.tension));
  }
  return [
    { id: s.id, start: R[0]!, segments: outer },
    { id: `${s.id}.counter`, start: L[0]!, segments: inner },
  ];
}

function shapeContour(s: Shape, glyph: string, errors: Diagnostic[]): Contour | undefined {
  const pts = s.points;
  if (pts.length < 3) {
    errors.push({ severity: "error", ...where(s, glyph), message: `shape ${s.id}: needs at least 3 points, found ${pts.length}` });
    return undefined;
  }
  const segs: Segment[] = [...pts.slice(1), pts[0]!].map((to) => ({ type: "line", to }));
  const a = area(pts[0]!, segs);
  if (!(a > 0)) {
    errors.push({
      severity: "error", ...where(s, glyph),
      message: `shape ${s.id}: points must run counterclockwise with positive area, found signed area ${a}`,
    });
    return undefined;
  }
  return { id: s.id, start: pts[0]!, segments: segs };
}

/** Expand every item of a skeleton. Any error gives no outline; all errors are reported. */
export function expand(skeleton: Skeleton): { outline?: Outline; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const contours: Contour[] = [];
  for (const item of skeleton.items) {
    if (item.kind === "shape") {
      const c = shapeContour(item, skeleton.glyph, diagnostics);
      if (c) contours.push(c);
    } else if (item.closed) {
      const cs = ring(item, skeleton.glyph, diagnostics);
      if (cs) contours.push(...cs);
    } else {
      const c = openStroke(item, skeleton.glyph, diagnostics);
      if (c) contours.push(c);
    }
  }
  if (diagnostics.some((d) => d.severity === "error")) return { diagnostics };
  return { outline: { glyph: skeleton.glyph, master: skeleton.master, contours }, diagnostics };
}
