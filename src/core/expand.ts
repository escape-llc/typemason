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
export function curve(P: Point, Q: Point, tP: Point, tQ: Point, tension: number, kP?: number, kQ?: number): Segment {
  const d = dist(P, Q);
  if (d === 0) return { type: "curve", c1: P, c2: Q, to: Q };
  // A knot's own tension replaces the stroke's at its end; in the fallback it scales d / 3 by knot / stroke (SPEC 6).
  const tp = kP ?? tension, tq = kQ ?? tension;
  const fb = (k: number | undefined) => (k === undefined || tension <= 0 ? d / 3 : Math.min((d / 3) * (k / tension), d));
  let h1 = fb(kP), h2 = fb(kQ);
  const den = cross(tP, tQ);
  if (Math.abs(den) >= PARALLEL) {
    // P + t*tP = Q - s*tQ
    const pq = sub(Q, P);
    const t = cross(pq, tQ) / den;
    const s = cross(tP, pq) / den;
    if (t > 0 && s > 0) {
      h1 = Math.min(tp * t, d);
      h2 = Math.min(tq * s, d);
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

/** The side points (right, left) of an end that trims have moved; a side no trim names is absent. */
type Moved = { right?: Point; left?: Point };
type Trimmed = { start?: Moved; end?: Moved };

/**
 * One applied trim side, for inspection: the side point before and after, and the target rail (two points on it; for a
 * flat target, the moved point and the point one unit along the flat line from it).
 */
export interface TrimRecord {
  instance: string; end: "start" | "end"; side: "left" | "right"; target: string;
  railFrom: Point; railTo: Point; from: Point; to: Point;
}

const RANGE_TOL = 1e-6;
const trimmable = (i: Stroke | Shape): i is Stroke => i.kind === "stroke" && !i.closed && i.knots.length >= 2;
const isLine = (i: Stroke | Shape): i is Stroke => i.kind === "stroke" && i.geometry === "line" && !i.closed && i.knots.length === 2;

/**
 * Trims (SPEC section 6): each side point of the end knot moves along its own rail (the line through it parallel to the
 * stroke's travel) to where that rail meets the named side rail of the target. Rails come from the placed knots, never
 * from moved points, so the order of instances and of trims does not matter. Every problem is reported.
 */
function applyTrims(sk: Skeleton, errors: Diagnostic[], records: TrimRecord[] = []): Map<string, Trimmed> {
  const result = new Map<string, Trimmed>();
  const byId = new Map<string, Stroke | Shape>();
  for (const it of sk.items) byId.set(it.id, it);
  for (const item of sk.items) {
    if (!item.trim?.length) continue;
    const seen = new Map<string, { sides: string; set: Set<"left" | "right"> }[]>();
    for (const t of item.trim) {
      const sides = t.sides ?? "both";
      const named: ("left" | "right")[] = sides === "both" ? ["left", "right"] : [sides];
      const goal = t.flat ? `the ${t.flat.axis} = ${t.flat.at} line` : `${t.to}.${t.side}`;
      const head = `glyph ${sk.glyph}, instance ${item.id}, trim of the ${t.end} end (sides: ${sides}) to ${goal}, master ${sk.master}`;
      const fail = (why: string) => errors.push({ severity: "error", ...where(item, sk.glyph), message: `${head}: ${why}` });
      if (!trimmable(item)) { fail(`only an open stroke with two or more knots can be trimmed; closed strokes, rings and shapes are not trimmable`); continue; }
      const earlier = seen.get(t.end) ?? [];
      const clash = earlier.find((e) => named.some((n) => e.set.has(n)));
      if (clash) {
        const shared = named.filter((n) => clash.set.has(n));
        const which = shared.length === 2 ? "both sides" : `the ${shared[0]} side`;
        fail(`${which} of the ${t.end} end is trimmed twice (this entry: ${sides}; earlier entry: ${clash.sides}). Expected the sides of trims on one end not to overlap`);
        continue;
      }
      earlier.push({ sides, set: new Set(named) });
      seen.set(t.end, earlier);
      if (t.flat && t.reach !== undefined) { fail(`reach (${t.reach}) cannot be combined with a flat ${t.flat.axis} target, which is already an infinite line. Expected no reach key`); continue; }
      const nk = item.knots.length;
      const k = t.end === "start" ? item.knots[0]! : item.knots[nk - 1]!;
      const neighbour = t.end === "start" ? item.knots[1]! : item.knots[nk - 2]!;
      const u = unit(k.dir);
      const D = dist(k.at, neighbour.at);
      const inward = t.end === "start" ? 1 : -1;
      let hit: (sgn: 1 | -1) => Point;
      let inRange = (_p: Point): boolean => true;
      let rangeWhy = "";
      let rail: Point[] = [];
      if (t.flat) {
        const i = t.flat.axis === "x" ? 0 : 1;
        if (Math.abs(u[i]) < PARALLEL) { fail(`this stroke runs along the ${t.flat.axis} = ${t.flat.at} line, so they never meet`); continue; }
        hit = (sgn) => { const P = side(k, sgn); return add(P, mul(u, (t.flat!.at - P[i]) / u[i])); };
      } else {
        const target = byId.get(t.to);
        if (!target) { fail(`there is no instance "${t.to}" in this glyph`); continue; }
        if (target === item) { fail(`a stroke cannot be trimmed to itself`); continue; }
        if (!isLine(target)) { fail(`the target ${t.to} is not a straight (line) stroke; curve targets are stage 3`); continue; }
        const v = unit(target.knots[0]!.dir);
        const den = cross(u, v);
        if (Math.abs(den) < PARALLEL) { fail(`the ${t.to}.${t.side} rail is parallel to this stroke, so they never meet`); continue; }
        const sign = t.side === "left" ? 1 : -1;
        const B1 = side(target.knots[0]!, sign), B2 = side(target.knots[1]!, sign);
        const len = (B2[0] - B1[0]) * v[0] + (B2[1] - B1[1]) * v[1];
        rail = [B1, B2];
        hit = (sgn) => { const P = side(k, sgn); return add(P, mul(u, cross(sub(B1, P), v) / den)); };
        if (t.reach !== "line") {
          inRange = (p) => { const s = (p[0] - B1[0]) * v[0] + (p[1] - B1[1]) * v[1]; return s >= -RANGE_TOL && s <= len + RANGE_TOL; };
          rangeWhy = `meets the ${t.to}.${t.side} rail at`;
        }
      }
      const right = hit(-1), left = hit(1);
      let ok = true;
      for (const [name, p] of [["right", right], ["left", left]] as const) {
        if (!named.includes(name)) continue;
        if (!inRange(p)) {
          fail(`the ${name} side of the end ${rangeWhy} (${p[0]}, ${p[1]}), outside that rail's own length. Expected a hit between its two ends`);
          ok = false;
        }
        const P0 = side(k, name === "left" ? 1 : -1);
        const a = ((p[0] - P0[0]) * u[0] + (p[1] - P0[1]) * u[1]) * inward;
        if (a >= D) {
          fail(`the ${name} side of the end would land at (${p[0]}, ${p[1]}), at or beyond the neighbouring knot, so the stroke would invert or vanish`);
          ok = false;
        }
      }
      if (!ok) continue;
      for (const [name, p] of [["right", right], ["left", left]] as const) {
        if (!named.includes(name)) continue;
        const flatRail: Point[] = t.flat ? [p, t.flat.axis === "x" ? [p[0], p[1] + 1] : [p[0] + 1, p[1]]] : [];
        const [railFrom, railTo] = t.flat ? flatRail : rail;
        records.push({ instance: item.id, end: t.end, side: name, target: t.flat ? `flat ${t.flat.axis}` : t.to, railFrom: railFrom!, railTo: railTo!, from: side(k, name === "left" ? 1 : -1), to: p });
      }
      const entry = result.get(item.id) ?? {};
      const moved: Moved = entry[t.end] ?? {};
      if (named.includes("right")) moved.right = right;
      if (named.includes("left")) moved.left = left;
      entry[t.end] = moved;
      result.set(item.id, entry);
    }
  }
  return result;
}

function openStroke(s: Stroke, glyph: string, errors: Diagnostic[], trimmed: Trimmed = {}): Contour | undefined {
  const ks = s.knots;
  const n = ks.length;
  if (n < 2) {
    errors.push({ severity: "error", ...where(s, glyph), message: `stroke ${s.id}: needs at least 2 knots, found ${n}` });
    return undefined;
  }
  let bad = false;
  if (s.cut === "flat") {
    for (const [label, k] of [["start", ks[0]!], ["end", ks[n - 1]!]] as const) {
      if (trimmed[label]?.left && trimmed[label]?.right) continue;   // trims on both sides replace the cut of its end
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
  if (trimmed.start?.right) R[0] = trimmed.start.right;
  if (trimmed.start?.left) L[0] = trimmed.start.left;
  if (trimmed.end?.right) R[n - 1] = trimmed.end.right;
  if (trimmed.end?.left) L[n - 1] = trimmed.end.left;
  const segs: Segment[] = [];
  const isCurve = s.geometry === "curve";
  const seg = (P: Point, Q: Point, tP: Point, tQ: Point, kP?: number, kQ?: number): Segment =>
    isCurve ? curve(P, Q, tP, tQ, s.tension, kP, kQ) : { type: "line", to: Q };
  for (let i = 0; i < n - 1; i++) segs.push(seg(R[i]!, R[i + 1]!, unit(ks[i]!.dir), unit(ks[i + 1]!.dir), ks[i]!.tension, ks[i + 1]!.tension));
  segs.push({ type: "line", to: L[n - 1]! });
  for (let i = n - 1; i > 0; i--) segs.push(seg(L[i]!, L[i - 1]!, mul(unit(ks[i]!.dir), -1), mul(unit(ks[i - 1]!.dir), -1), ks[i]!.tension, ks[i - 1]!.tension));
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
    outer.push(curve(R[i]!, R[j]!, unit(ks[i]!.dir), unit(ks[j]!.dir), s.tension, ks[i]!.tension, ks[j]!.tension));
  }
  // counter: left-of-travel points in reverse order starting from the first knot (top, right, bottom, left)
  const order = [0, ...Array.from({ length: n - 1 }, (_, i) => n - 1 - i)];
  const L = order.map((i) => side(ks[i]!, 1));
  const rev = order.map((i) => mul(unit(ks[i]!.dir), -1));
  const inner: Segment[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    inner.push(curve(L[i]!, L[j]!, rev[i]!, rev[j]!, s.tension, ks[order[i]!]!.tension, ks[order[j]!]!.tension));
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
  const { contours, diagnostics } = expandDetailed(skeleton);
  if (diagnostics.some((d) => d.severity === "error")) return { diagnostics };
  return { outline: { glyph: skeleton.glyph, master: skeleton.master, contours }, diagnostics };
}

/** expand, keeping what it can: the contours of the items that expanded, even when others failed, and the applied trims. */
export function expandDetailed(skeleton: Skeleton): { contours: Contour[]; trims: TrimRecord[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const contours: Contour[] = [];
  const records: TrimRecord[] = [];
  const trims = applyTrims(skeleton, diagnostics, records);
  for (const item of skeleton.items) {
    if (item.kind === "shape") {
      const c = shapeContour(item, skeleton.glyph, diagnostics);
      if (c) contours.push(c);
    } else if (item.closed) {
      const cs = ring(item, skeleton.glyph, diagnostics);
      if (cs) contours.push(...cs);
    } else {
      const c = openStroke(item, skeleton.glyph, diagnostics, trims.get(item.id));
      if (c) contours.push(c);
    }
  }
  return { contours, trims: records, diagnostics };
}
