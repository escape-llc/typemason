// Independent tests for issue #33 (M2c expand): contract sections 4 and 7 of issue #14 comment 7897918060, SPEC.md section 6,
// docs/LAWS.md P05 to P10 and P12 (P09, P10, P12 are new in the contract; their text is contract section 6).
// Every expected number below is worked out by hand from the contract (comments show the arithmetic). Nothing was
// computed by running the code. Skeletons are built by hand: no dependency on place or bind.
// Tolerance is 1e-9 for numbers.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAllDocuments } from "yaml";
import * as raw from "./index.ts";

// ---------------------------------------------------------------- the API as the tests expect it
type Pt = readonly [number, number];
interface Span { file: string; line: number; col: number; endLine: number; endCol: number }
interface Source { span: Span; doc: string; path: string; text: string }
interface Diag { severity: "error" | "warning"; span: Span; doc: string; path: string; text: string; message: string }
interface Knot { name?: string; at: Pt; dir: number; width: number }
interface Stroke { kind: "stroke"; id: string; closed: boolean; geometry: "line" | "curve"; knots: any[]; tension: number; cut: "square" | "flat"; source?: Source }
interface Shape { kind: "shape"; id: string; points: Pt[]; source?: Source }
interface Skeleton { glyph: string; master: string; items: (Stroke | Shape)[] }
type Seg = { type: "line"; to: Pt } | { type: "curve"; c1: Pt; c2: Pt; to: Pt };
// element types are any[] because the repo compiles with noUncheckedIndexedAccess and the tests index freely
interface Contour { id: string; start: Pt; segments: any[] }
interface Outline { glyph: string; master: string; contours: any[] }
interface Core { expand(s: Skeleton): { outline?: Outline; diagnostics: Diag[] } }
const core = raw as unknown as Core;

// ---------------------------------------------------------------- helpers
const TOL = 1e-9;
const R2 = Math.SQRT2;
function near(actual: number, expected: number, what: string): void {
  assert.ok(Math.abs(actual - expected) <= TOL, `${what}: expected ${expected}, got ${actual}`);
}
function nearPt(actual: Pt, expected: Pt, what: string): void {
  near(actual[0], expected[0], `${what}.x`);
  near(actual[1], expected[1], `${what}.y`);
}
const knot = (x: number, y: number, dir: number, width: number, name?: string): Knot =>
  name ? { name, at: [x, y], dir, width } : { at: [x, y], dir, width };
const stroke = (id: string, knots: Knot[], o: Partial<Stroke> = {}): Stroke =>
  ({ kind: "stroke", id, closed: false, geometry: (o.closed || (o.tension ?? 0) > 0) ? "curve" : "line", knots, tension: 0, cut: "square", ...o });
const shape = (id: string, points: Pt[], source?: Source): Shape => (source ? { kind: "shape", id, points, source } : { kind: "shape", id, points });
const skel = (...items: (Stroke | Shape)[]): Skeleton => ({ glyph: "t", master: "regular", items });

/** Run expand and demand a clean outline (no vacuous pass: an absent outline throws). */
function run(s: Skeleton): Outline {
  const r = core.expand(s);
  const errs = r.diagnostics.filter((d) => d.severity === "error");
  if (errs.length) throw new Error(`unexpected errors: ${errs.map((d) => d.message).join("; ")}`);
  if (!r.outline) throw new Error("expand returned no outline");
  return r.outline;
}
function runErr(s: Skeleton): { outline?: Outline; errors: Diag[] } {
  const r = core.expand(s);
  const errors = r.diagnostics.filter((d) => d.severity === "error");
  if (errors.length === 0) throw new Error("expected an error diagnostic, got none");
  return { outline: r.outline, errors };
}

type Want = ["L", number, number] | ["C", number, number, number, number, number, number];
function expectContour(c: Contour, id: string, start: Pt, want: Want[]): void {
  assert.equal(c.id, id, "contour id");
  nearPt(c.start, start, `${id}.start`);
  assert.equal(c.segments.length, want.length, `${id}: segment count`);
  want.forEach((w, i) => {
    const s = c.segments[i];
    if (w[0] === "L") {
      assert.equal(s.type, "line", `${id}[${i}] type`);
      nearPt(s.to, [w[1], w[2]], `${id}[${i}].to`);
    } else {
      assert.equal(s.type, "curve", `${id}[${i}] type`);
      if (s.type !== "curve") return;
      nearPt(s.c1, [w[1], w[2]], `${id}[${i}].c1`);
      nearPt(s.c2, [w[3], w[4]], `${id}[${i}].c2`);
      nearPt(s.to, [w[5], w[6]], `${id}[${i}].to`);
    }
  });
}

/** Signed area by flattening (64 samples per cubic). Positive is counterclockwise. */
function area(c: Contour): number {
  const pts: Pt[] = [c.start];
  let p = c.start;
  for (const s of c.segments) {
    if (s.type === "line") pts.push(s.to);
    else {
      for (let i = 1; i <= 64; i++) {
        const t = i / 64, u = 1 - t;
        pts.push([
          u * u * u * p[0] + 3 * u * u * t * s.c1[0] + 3 * u * t * t * s.c2[0] + t * t * t * s.to[0],
          u * u * u * p[1] + 3 * u * u * t * s.c1[1] + 3 * u * t * t * s.c2[1] + t * t * t * s.to[1],
        ]);
      }
    }
    p = s.to;
  }
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i] as Pt, [x2, y2] = pts[(i + 1) % pts.length] as Pt;
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}
const types = (c: Contour): string => c.segments.map((s: Seg) => (s.type === "line" ? "L" : "C")).join("");

/** Deterministic generator (mulberry32), fixed seeds. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SRC: Source = {
  span: { file: "glyphs/H.yaml", line: 12, col: 5, endLine: 12, endCol: 40 },
  doc: "Glyph/H", path: "spec.use[1]", text: "{ id: bar, part: crossbar }",
};

/** The contract's ring (100 wide, 200 high, cap 10, side 20) as place makes it: top, left, bottom, right; ccw. */
function ringKnots(dx = 0): Knot[] {
  return [
    knot(50 + dx, 195, 180, 10, "top"),
    knot(10 + dx, 100, 270, 20, "left"),
    knot(50 + dx, 5, 0, 10, "bottom"),
    knot(90 + dx, 100, 90, 20, "right"),
  ];
}
const ring = (id = "o", dx = 0, o: Partial<Stroke> = {}): Stroke =>
  stroke(id, ringKnots(dx), { closed: true, tension: 0.55, ...o });

// ---------------------------------------------------------------- 4.1, 4.2: open stroke, square caps (P05)
test("P05 vertical stem: right side first, start = right of knot 0, four lines, area +2000", () => {
  // knots (10,0) and (10,100), dir 90, width 20. Right of travel = dir - 90 = 0, so right(k) = (10 + 10, y) = (20, y); left = (0, y).
  const o = run(skel(stroke("stem", [knot(10, 0, 90, 20), knot(10, 100, 90, 20)])));
  assert.equal(o.contours.length, 1);
  expectContour(o.contours[0], "stem", [20, 0], [["L", 20, 100], ["L", 0, 100], ["L", 0, 0], ["L", 20, 0]]);
  near(area(o.contours[0]), 2000, "area (20 x 100)"); // hand: 20 * 100
});

test("P05 horizontal bar: right of a +x stroke is below it, contour is counterclockwise", () => {
  // knots (0,10) and (100,10), dir 0, width 20. Right = dir - 90 = -90 (down): right(k) = (x, 10 - 10) = (x, 0); left = (x, 20).
  const o = run(skel(stroke("bar", [knot(0, 10, 0, 20), knot(100, 10, 0, 20)])));
  expectContour(o.contours[0], "bar", [0, 0], [["L", 100, 0], ["L", 100, 20], ["L", 0, 20], ["L", 0, 0]]);
  near(area(o.contours[0]), 2000, "area (100 x 20)");
});

test("P05 outline carries glyph and master through", () => {
  const o = run({ glyph: "H", master: "bold", items: [stroke("s", [knot(10, 0, 90, 20), knot(10, 100, 90, 20)])] });
  assert.equal(o.glyph, "H");
  assert.equal(o.master, "bold");
});

test("P05 diagonal, square cut: side points at half the width along the normal", () => {
  // knots (0,0) and (100,100), dir 45, width 20. Right = dir - 90 = -45: offset 10*(cos -45, sin -45) = (7.0710678, -7.0710678) = (5*R2, -5*R2)... 10/R2 = 5*R2.
  const h = 5 * R2; // 10 * cos 45
  const o = run(skel(stroke("d", [knot(0, 0, 45, 20), knot(100, 100, 45, 20)])));
  expectContour(o.contours[0], "d", [h, -h], [
    ["L", 100 + h, 100 - h], ["L", 100 - h, 100 + h], ["L", -h, h], ["L", h, -h],
  ]);
  near(area(o.contours[0]), 2000 * R2, "area: width 20 x length 100*R2"); // hand: 20 * 100 * sqrt 2
});

// ---------------------------------------------------------------- 4.6: cut flat (P09)
test("P09 diagonal, flat cut: the contract's example gives (14.142, 0) and (-14.142, 0)", () => {
  // Start knot (0,0) dir 45 width 20: side points (h,-h) and (-h,h), h = 5*R2. Slide along direction (cos45, sin45) to y = 0:
  // right: (h,-h) + k(1,1)/R2 with y = 0 -> k = R2*h = 10 -> (h + h, 0) = (10*R2, 0) = (14.142, 0). left: k = -10 -> (-10*R2, 0).
  // End knot (100,100): right (100+h, 100-h) -> (100 + 10*R2, 100); left (100-h, 100+h) -> (100 - 10*R2, 100).
  const w = 10 * R2;
  const o = run(skel(stroke("d", [knot(0, 0, 45, 20), knot(100, 100, 45, 20)], { cut: "flat" })));
  expectContour(o.contours[0], "d", [w, 0], [
    ["L", 100 + w, 100], ["L", 100 - w, 100], ["L", -w, 0], ["L", w, 0],
  ]);
  near(w, 14.142135623730951, "sanity of the contract number");
  near(area(o.contours[0]), 2 * w * 100, "area: parallelogram, base 2w, height 100");
});

test("P09 flat cut: the cap edge is horizontal and the side edges keep the stroke direction (leaning left, dir 120)", () => {
  // dir 120, width 20, knots (50,0) and (20,100)? heading must be 120 degrees: step (cos120, sin120)*L = (-0.5, 0.8660254)*L.
  // Use L = 100/0.8660254... keep exact: end = (50 - 50/ R3?, ...). Instead choose L with sin = R3/2: L = 200/R3, so end y = 100 and end x = 50 - 100/R3.
  const R3 = Math.sqrt(3);
  const a = knot(50, 0, 120, 20), b = knot(50 - 100 / R3, 100, 120, 20);
  const o = run(skel(stroke("l", [a, b], { cut: "flat" })));
  const c = o.contours[0];
  // start knot y = 0 and end knot y = 100: first point at y 0, side 1 ends at y 100, cap ends at y 100, side 2 ends at y 0.
  near(c.start[1], 0, "start y");
  near(c.segments[0].to[1], 100, "right side end y");
  near(c.segments[1].to[1], 100, "end cap is horizontal");
  near(c.segments[2].to[1], 0, "left side end y");
  nearPt(c.segments[3].to, c.start, "returns to start");
  // side edge direction parallel to (cos120, sin120) = (-0.5, R3/2): cross product with the edge is 0.
  const e = [c.segments[0].to[0] - c.start[0], c.segments[0].to[1] - c.start[1]];
  near(e[0]! * (R3 / 2) - e[1]! * -0.5, 0, "right side edge parallel to dir");
  // horizontal cut width = 20 / |sin 120| = 20 / (R3/2) = 40/R3: the cap spans that much in x.
  near(Math.abs(c.segments[1].to[0] - c.segments[0].to[0]), 40 / R3, "cap length 20/|sin dir|");
});

test("P09 flat cut on a horizontal end is an error naming the item, and gives no outline", () => {
  const { outline, errors } = runErr(skel(stroke("bar", [knot(0, 10, 0, 20), knot(100, 10, 0, 20)], { cut: "flat" })));
  assert.equal(outline, undefined);
  assert.ok(errors.some((d) => /flat/.test(d.message)), "message mentions flat");
  assert.ok(errors.every((d) => d.path === "bar" || d.text !== undefined));
});

test("P09 flat cut: dir 180 and dir 0.01 are also horizontal (|sin| < 1e-3); dir 90 and 45 are fine", () => {
  // sin 180 = 0; sin 0.01 degrees = 1.745e-4 < 1e-3.
  for (const dir of [180, 0.01, 359.99]) {
    const { errors } = runErr(skel(stroke("h", [knot(0, 0, dir, 10), knot(1, 0, dir, 10)], { cut: "flat" })));
    assert.ok(errors.length >= 1, `dir ${dir}`);
  }
  for (const dir of [90, 45, 270]) {
    run(skel(stroke("v", [knot(0, 0, dir, 10), knot(0, 1, dir, 10)], { cut: "flat" })));
  }
});

test("P09 flat cut: error when only the far end is horizontal", () => {
  const s = stroke("c", [knot(0, 0, 90, 10), knot(30, 30, 0, 10)], { cut: "flat", tension: 0.55 });
  const { errors } = runErr(skel(s));
  assert.ok(errors.length >= 1);
});

test("P09 flat cut is not applied to square cut strokes: a horizontal square stroke is fine", () => {
  run(skel(stroke("bar", [knot(0, 10, 0, 20), knot(100, 10, 0, 20)], { cut: "square" })));
});

// ---------------------------------------------------------------- 4.5: handles (P06, P07)
// All handle cases use width 0 so both sides coincide with the centreline and the numbers are easy to check by hand.
// An open two-knot curve gives [right curve, end cap line, left curve, start cap line].
const curve2 = (a: Knot, b: Knot, tension = 0.55): Skeleton => skel(stroke("c", [a, b], { tension }));

test("P06 tangents meet inside (t > 0, s > 0): handles are tension * |PM|", () => {
  // P = (0,0) dir 0 (tP = (1,0)); Q = (100,100) dir 90 (tQ = (0,1)). M = (100,0): t = 100, s = 100. d = sqrt(20000) = 141.42 > 55.
  // c1 = P + 0.55*100*(1,0) = (55,0). c2 = Q - 0.55*100*(0,1) = (100,45).
  // Left side runs Q -> P with reversed tangents (0,-1) and (-1,0): same M. c1 = (100,100) + 55*(0,-1) = (100,45). c2 = (0,0) - 55*(-1,0) = (55,0).
  const o = run(curve2(knot(0, 0, 0, 0), knot(100, 100, 90, 0)));
  expectContour(o.contours[0], "c", [0, 0], [
    ["C", 55, 0, 100, 45, 100, 100],
    ["L", 100, 100],
    ["C", 100, 45, 55, 0, 0, 0],
    ["L", 0, 0],
  ]);
});

test("P06 tension is clamped to d: tension 2 gives handles of length d = sqrt(20000)", () => {
  // Same geometry; tension*|PM| = 200 > d = 141.4213562373095, so each handle is d long.
  const d = Math.sqrt(20000);
  const o = run(curve2(knot(0, 0, 0, 0), knot(100, 100, 90, 0), 2));
  const s = o.contours[0].segments[0];
  assert.equal(s.type, "curve");
  if (s.type !== "curve") return;
  nearPt(s.c1, [d, 0], "c1 = P + d*tP");
  nearPt(s.c2, [100, 100 - d], "c2 = Q - d*tQ");
});

test("P06 parallel tangents: no meeting point, handles are d/3", () => {
  // P = (0,0), Q = (90,30), both dir 0 -> cross = 0. d = sqrt(8100 + 900) = sqrt(9000). c1 = (d/3, 0), c2 = (90 - d/3, 30).
  const d3 = Math.sqrt(9000) / 3;
  const o = run(curve2(knot(0, 0, 0, 0), knot(90, 30, 0, 0)));
  expectContour(o.contours[0], "c", [0, 0], [
    ["C", d3, 0, 90 - d3, 30, 90, 30],
    ["L", 90, 30],
    // left side: Q -> P, tangents (-1,0) at both ends: c1 = Q + d3*(-1,0) = (90 - d3, 30), c2 = P - d3*(-1,0) = (d3, 0)
    ["C", 90 - d3, 30, d3, 0, 0, 0],
    ["L", 0, 0],
  ]);
});

test("P06 collinear straight run from a curve stroke: handles are d/3 on the line (still curve segments)", () => {
  // P = (0,0), Q = (90,0), dir 0: d = 90, d/3 = 30. Owner decision 3: segment type stays curve.
  const o = run(curve2(knot(0, 0, 0, 0), knot(90, 0, 0, 0)));
  expectContour(o.contours[0], "c", [0, 0], [
    ["C", 30, 0, 60, 0, 90, 0], ["L", 90, 0], ["C", 60, 0, 30, 0, 0, 0], ["L", 0, 0],
  ]);
});

test("P06 s <= 0 (tangents meet behind Q): handles are d/3", () => {
  // P = (0,0) dir 0 (tP = (1,0)); Q = (100,100) dir 270 (tQ = (0,-1)). Q - s*tQ = (100, 100 + s) must have y = 0: s = -100 -> fall back.
  // d = sqrt(20000); d/3 = 47.14045207910317. c1 = (d/3, 0); c2 = Q - d/3*(0,-1) = (100, 100 + d/3).
  const d3 = Math.sqrt(20000) / 3;
  const o = run(curve2(knot(0, 0, 0, 0), knot(100, 100, 270, 0)));
  const s = o.contours[0].segments[0];
  assert.equal(s.type, "curve");
  if (s.type !== "curve") return;
  nearPt(s.c1, [d3, 0], "c1");
  nearPt(s.c2, [100, 100 + d3], "c2");
});

test("P06 t <= 0 (tangents meet behind P): handles are d/3", () => {
  // P = (0,0) dir 180 (tP = (-1,0)); Q = (100,100) dir 90 (tQ = (0,1)). M = (100,0): P + t*(-1,0) = (100,0) gives t = -100 -> fall back.
  // c1 = P + d3*(-1,0) = (-d3, 0); c2 = Q - d3*(0,1) = (100, 100 - d3).
  const d3 = Math.sqrt(20000) / 3;
  const o = run(curve2(knot(0, 0, 180, 0), knot(100, 100, 90, 0)));
  const s = o.contours[0].segments[0];
  assert.equal(s.type, "curve");
  if (s.type !== "curve") return;
  nearPt(s.c1, [-d3, 0], "c1");
  nearPt(s.c2, [100, 100 - d3], "c2");
});

test("P06 d = 0: both handles sit on the point (zero-length segments are still emitted)", () => {
  const o = run(curve2(knot(5, 5, 0, 0), knot(5, 5, 90, 0)));
  expectContour(o.contours[0], "c", [5, 5], [
    ["C", 5, 5, 5, 5, 5, 5], ["L", 5, 5], ["C", 5, 5, 5, 5, 5, 5], ["L", 5, 5],
  ]);
});

test("P06 each side has its own meeting point: offset points are the P and Q (width 10 on the same quarter turn)", () => {
  // Knots (0,0) dir 0 and (100,100) dir 90, width 10. Right of travel: dir-90. Knot0 right = (0,-5), knot1 right (dir 0 offset) = (105,100).
  // Right segment P = (0,-5), Q = (105,100): tP = (1,0), tQ = (0,1): M = (105,-5): |PM| = 105, |QM| = 105. d = sqrt(105^2 + 105^2) = 105*R2 = 148.5 > 57.75.
  // c1 = P + 0.55*105*(1,0) = (57.75, -5). c2 = Q - 57.75*(0,1) = (105, 42.25).
  // Left: knot1 left = (95,100), knot0 left = (0,5). Segment Q' -> P' runs from (95,100) with tangent (0,-1) to (0,5) with tangent (-1,0).
  // M = (95,5): |PM| = 95, |QM| = 95. c1 = (95,100) + 0.55*95*(0,-1) = (95, 47.75); c2 = (0,5) - 52.25*(-1,0) = (52.25, 5).
  const o = run(curve2(knot(0, 0, 0, 10), knot(100, 100, 90, 10)));
  expectContour(o.contours[0], "c", [0, -5], [
    ["C", 57.75, -5, 105, 42.25, 105, 100],
    ["L", 95, 100],
    ["C", 95, 47.75, 52.25, 5, 0, 5],
    ["L", 0, -5],
  ]);
});

test("P05/P06 open stroke with n knots has 2n segments: n-1 right, cap, n-1 left, cap (n = 3, curve)", () => {
  const o = run(skel(stroke("c", [knot(0, 0, 0, 10), knot(50, 20, 20, 10), knot(100, 0, 340, 10)], { tension: 0.55 })));
  assert.equal(o.contours[0].segments.length, 6);
  assert.equal(types(o.contours[0]), "CCLCCL");
});

test("P05 end cap of a curve is a line from right(n-1) to left(n-1); start cap closes back to start", () => {
  // knots (0,0) dir 0 and (100,100) dir 90, width 10: right(1) = (105,100), left(1) = (95,100); right(0) = (0,-5), left(0) = (0,5).
  const o = run(curve2(knot(0, 0, 0, 10), knot(100, 100, 90, 10)));
  const c = o.contours[0];
  nearPt(c.segments[0].to, [105, 100], "right(n-1)");
  nearPt(c.segments[1].to, [95, 100], "left(n-1)");
  nearPt(c.segments[2].to, [0, 5], "left(0)");
  nearPt(c.segments[3].to, c.start, "start cap ends at start");
});

test("P05 zero-width knots still emit all segments (a width-0 vertical line is four zero-area segments)", () => {
  const o = run(skel(stroke("z", [knot(10, 0, 90, 0), knot(10, 100, 90, 0)])));
  expectContour(o.contours[0], "z", [10, 0], [["L", 10, 100], ["L", 10, 100], ["L", 10, 0], ["L", 10, 0]]);
  near(area(o.contours[0]), 0, "area");
});

test("P05 mixed zero width: width 0 at the start, 20 at the end of a vertical line gives a triangle-like quad", () => {
  // knots (10,0) w 0 and (10,100) w 20, dir 90: right(0) = left(0) = (10,0); right(1) = (20,100); left(1) = (0,100).
  const o = run(skel(stroke("w", [knot(10, 0, 90, 0), knot(10, 100, 90, 20)])));
  expectContour(o.contours[0], "w", [10, 0], [["L", 20, 100], ["L", 0, 100], ["L", 10, 0], ["L", 10, 0]]);
  near(area(o.contours[0]), 1000, "triangle: base 20, height 100"); // hand: 20*100/2
});

// ---------------------------------------------------------------- 4.3: ring (P08, P12)
test("P12 ring 100x200, cap 10, side 20: outer ccw from right(top), counter cw from left(top), four curves each", () => {
  // Hand-worked in the report: outer points (50,200), (0,100), (50,0), (100,100); counter (50,190), (80,100), (50,10), (20,100).
  // Outer handles: segment lengths |PM|/|QM| are 50 and 100 in alternation, so 0.55*50 = 27.5 and 0.55*100 = 55; d = sqrt(12500) = 111.8 > 55.
  const o = run(skel(ring()));
  assert.equal(o.contours.length, 2);
  expectContour(o.contours[0], "o", [50, 200], [
    ["C", 22.5, 200, 0, 155, 0, 100],
    ["C", 0, 45, 22.5, 0, 50, 0],
    ["C", 77.5, 0, 100, 45, 100, 100],
    ["C", 100, 155, 77.5, 200, 50, 200],
  ]);
  // Counter: left-of-travel points top (50,190), right (80,100), bottom (50,10), left (20,100); reversed tangents; |PM|/|QM| = 30 and 90:
  // 0.55*30 = 16.5, 0.55*90 = 49.5; d = sqrt(30^2 + 90^2) = 94.87 > 49.5.
  expectContour(o.contours[1], "o.counter", [50, 190], [
    ["C", 66.5, 190, 80, 149.5, 80, 100],
    ["C", 80, 50.5, 66.5, 10, 50, 10],
    ["C", 33.5, 10, 20, 50.5, 20, 100],
    ["C", 20, 149.5, 33.5, 190, 50, 190],
  ]);
});

test("P08/P12 ring: outer area > 0, counter area < 0", () => {
  const o = run(skel(ring()));
  assert.ok(area(o.contours[0]) > 0, "outer ccw");
  assert.ok(area(o.contours[1]) < 0, "counter cw");
  // The outer box is 100 x 200; the shape lies inside it, so its area is below 20000 and above the counter's.
  assert.ok(area(o.contours[0]) < 20000);
  assert.ok(-area(o.contours[1]) < area(o.contours[0]));
});

test("P12 a flipped ring (place has reversed it: first knot stays first, dirs +180) still gives outer ccw then counter cw", () => {
  // Contract 3.4: a horizontal flip of the ring above is the ring translated by -100 once place has reversed it. Expected = original shifted by -100 in x.
  const o = run(skel(ring("o", -100)));
  expectContour(o.contours[0], "o", [-50, 200], [
    ["C", -77.5, 200, -100, 155, -100, 100],
    ["C", -100, 45, -77.5, 0, -50, 0],
    ["C", -22.5, 0, 0, 45, 0, 100],
    ["C", 0, 155, -22.5, 200, -50, 200],
  ]);
  assert.equal(o.contours[1].id, "o.counter");
  nearPt(o.contours[1].start, [-50, 190], "counter start");
  assert.ok(area(o.contours[0]) > 0 && area(o.contours[1]) < 0);
});

test("P12 ring: contour order is outer then counter, ids follow the instance id", () => {
  const o = run(skel(ring("ring7")));
  assert.deepEqual(o.contours.map((c) => c.id), ["ring7", "ring7.counter"]);
});

test("P10 ring segments are curves, no caps", () => {
  const o = run(skel(ring()));
  assert.equal(types(o.contours[0]), "CCCC");
  assert.equal(types(o.contours[1]), "CCCC");
});

// ---------------------------------------------------------------- 4.4: segment types are structural (P10)
test("P10 segment types: line stroke LLLL, curve stroke CCLCCL, whatever the widths", () => {
  const lineA = run(skel(stroke("l", [knot(0, 0, 90, 20), knot(0, 100, 90, 20)])));
  const lineB = run(skel(stroke("l", [knot(0, 0, 90, 0), knot(0, 100, 90, 3)])));
  assert.equal(types(lineA.contours[0]), "LLLL");
  assert.equal(types(lineB.contours[0]), "LLLL");
  const mk = (w: [number, number, number]) =>
    run(skel(stroke("c", [knot(0, 0, 0, w[0]), knot(50, 30, 30, w[1]), knot(100, 30, 0, w[2])], { tension: 0.55 })));
  for (const w of [[20, 10, 20], [0, 0, 0], [4, 30, 1], [0, 8, 0]] as [number, number, number][]) {
    assert.equal(types(mk(w).contours[0]), "CCLCCL", `widths ${w}`);
  }
});

test("P10 geometry decides the segment type, not tension or values (owner decision 3)", () => {
  // A straight stem from a curve Part with tension 0 still gets curve segments on its sides; a line Part gets lines.
  const k = () => [knot(10, 0, 90, 20), knot(10, 100, 90, 20)];
  const c = run(skel(stroke("c", k(), { geometry: "curve", tension: 0 }))).contours[0];
  assert.equal(types(c), "CLCL");
  const c2 = run(skel(stroke("c", k(), { geometry: "curve", tension: 0.55 }))).contours[0];
  assert.equal(types(c2), "CLCL");
  const l = run(skel(stroke("l", k(), { geometry: "line", tension: 0 }))).contours[0];
  assert.equal(types(l), "LLLL");
});

test("P10 shapes give lines only", () => {
  const o = run(skel(shape("sq", [[0, 0], [10, 0], [10, 10], [0, 10]])));
  assert.equal(types(o.contours[0]), "LLLL");
});

// ---------------------------------------------------------------- 4.7: shapes
test("shape: one contour, start = first point, a line to each next point and back to start", () => {
  // Square (0,0) (10,0) (10,10) (0,10): counterclockwise, area +100.
  const o = run(skel(shape("sq", [[0, 0], [10, 0], [10, 10], [0, 10]])));
  assert.equal(o.contours.length, 1);
  expectContour(o.contours[0], "sq", [0, 0], [["L", 10, 0], ["L", 10, 10], ["L", 0, 10], ["L", 0, 0]]);
  near(area(o.contours[0]), 100, "area");
});

test("shape: a triangle keeps its point order (start is the first point, not the lowest)", () => {
  // (5,5) (15,5) (5,25): shoelace = 1/2 * (5*5-15*5 + 15*25-5*5 + 5*5-5*25) = 1/2 * (-50 + 350 - 100) = 100.
  const o = run(skel(shape("tri", [[5, 5], [15, 5], [5, 25]])));
  expectContour(o.contours[0], "tri", [5, 5], [["L", 15, 5], ["L", 5, 25], ["L", 5, 5]]);
});

test("shape: clockwise points are an error naming the shape, and no outline", () => {
  const { outline, errors } = runErr(skel(shape("bad", [[0, 0], [0, 10], [10, 10], [10, 0]])));
  assert.equal(outline, undefined);
  assert.ok(errors.some((d) => d.message.includes("bad") || d.path === "bad"), "names the shape");
});

test("shape: zero signed area (collinear points) is an error (area must be positive)", () => {
  const { errors } = runErr(skel(shape("flat", [[0, 0], [5, 0], [10, 0]])));
  assert.ok(errors.length >= 1);
});

test("contours come out in use order, one per piece, mixed items", () => {
  const o = run(skel(
    stroke("stem", [knot(10, 0, 90, 20), knot(10, 100, 90, 20)]),
    ring("o", 100),
    shape("dot", [[0, 0], [4, 0], [4, 4], [0, 4]]),
  ));
  assert.deepEqual(o.contours.map((c) => c.id), ["stem", "o", "o.counter", "dot"]);
});

test("all problems are reported, not just the first", () => {
  const { errors } = runErr(skel(
    shape("a", [[0, 0], [0, 10], [10, 10]]),
    stroke("bar", [knot(0, 10, 0, 20), knot(100, 10, 0, 20)], { cut: "flat" }),
  ));
  assert.ok(errors.length >= 2, `expected at least 2 errors, got ${errors.length}`);
});

// ---------------------------------------------------------------- errors are an interface (rule 7)
test("error shape without source: doc Skeleton/<glyph>, path = item id, span line 1 col 1", () => {
  const { errors } = runErr({ glyph: "H", master: "bold", items: [stroke("bar", [knot(0, 10, 0, 20), knot(100, 10, 0, 20)], { cut: "flat" })] });
  const d = errors[0]!;
  assert.equal(d.severity, "error");
  assert.equal(d.doc, "Skeleton/H");
  assert.equal(d.path, "bar");
  assert.equal(d.span.line, 1);
  assert.equal(d.span.col, 1);
  assert.equal(typeof d.span.file, "string");
  assert.equal(typeof d.message, "string");
  assert.ok(d.message.length > 0);
});

test("error shape with source: doc, path, span and text come from the item's source", () => {
  const { errors } = runErr(skel(stroke("bar", [knot(0, 10, 0, 20), knot(100, 10, 0, 20)], { cut: "flat", source: SRC })));
  const d = errors[0]!;
  assert.equal(d.doc, SRC.doc);
  assert.equal(d.path, SRC.path);
  assert.deepEqual(d.span, SRC.span);
  assert.equal(d.text, SRC.text);
});

test("error shape with source on a shape item too", () => {
  const { errors } = runErr(skel(shape("bad", [[0, 0], [0, 10], [10, 10], [10, 0]], SRC)));
  assert.equal(errors[0]!.doc, SRC.doc);
  assert.deepEqual(errors[0]!.span, SRC.span);
});

// ---------------------------------------------------------------- determinism, purity (F02 flavour)
test("deterministic: the same skeleton gives byte-identical JSON, and the input is not changed", () => {
  const s = skel(
    stroke("c", [knot(0, 0, 0, 10), knot(50, 20, 20, 10), knot(100, 0, 340, 10)], { tension: 0.55 }),
    ring("o", 200),
    shape("dot", [[0, 0], [4, 0], [4, 4], [0, 4]]),
  );
  const before = JSON.stringify(s);
  const a = JSON.stringify(core.expand(s));
  const b = JSON.stringify(core.expand(s));
  assert.equal(a, b);
  assert.equal(JSON.stringify(s), before, "input unchanged");
  assert.equal(JSON.stringify(core.expand(JSON.parse(before))), a, "a structural copy gives the same bytes");
});

test("no NaN or infinity in any output, including zero-width and d = 0 cases", () => {
  const o = run(skel(
    stroke("z", [knot(5, 5, 0, 0), knot(5, 5, 90, 0)], { tension: 0.55 }),
    stroke("p", [knot(0, 0, 0, 0), knot(90, 30, 0, 0)], { tension: 0.55 }),
  ));
  for (const c of o.contours) {
    const all = [c.start, ...c.segments.flatMap((s: Seg) => (s.type === "line" ? [s.to] : [s.c1, s.c2, s.to]))];
    for (const p of all) assert.ok(Number.isFinite(p[0]) && Number.isFinite(p[1]), `${c.id} finite`);
  }
});

// ---------------------------------------------------------------- laws as properties (fixed seeds)
function randomOpenCurve(r: () => number, id: string, widths?: number[]): Stroke {
  const n = 2 + Math.floor(r() * 4); // 2..5
  const ks: Knot[] = [];
  let x = 0;
  for (let i = 0; i < n; i++) {
    const w = widths ? widths[i % widths.length]! : 2 + r() * 14;
    ks.push(knot(x, (r() - 0.5) * 30, (r() - 0.5) * 40, w));
    x += 40 + r() * 40;
  }
  return stroke(id, ks, { tension: 0.55 });
}
function randomRing(r: () => number, id: string): Stroke {
  const width = 60 + r() * 140, height = 100 + r() * 200;
  const cap = 4 + r() * (height / 2 - 20), side = 4 + r() * (width / 2 - 10);
  return stroke(id, [
    knot(width / 2, height - cap / 2, 180, cap, "top"),
    knot(side / 2, height / 2, 270, side, "left"),
    knot(width / 2, cap / 2, 0, cap, "bottom"),
    knot(width - side / 2, height / 2, 90, side, "right"),
  ], { closed: true, tension: 0.55 });
}
const endsAtStart = (c: Contour): boolean => {
  const last = c.segments[c.segments.length - 1].to;
  return Math.abs(last[0] - c.start[0]) <= TOL && Math.abs(last[1] - c.start[1]) <= TOL;
};

test("P05 law: every contour's last segment ends at its start (open strokes, rings, shapes, flat cuts)", () => {
  const r = rng(20240601);
  let seen = 0;
  for (let i = 0; i < 150; i++) {
    const o = run(skel(randomOpenCurve(r, "c"), randomRing(r, "o"), shape("s", [[0, 0], [1 + r() * 9, 0], [1 + r() * 9, 10]])));
    for (const c of o.contours) { assert.ok(endsAtStart(c), `${c.id} ends at start`); seen++; }
    const d = run(skel(stroke("d", [knot(0, 0, 20 + r() * 140, 6 + r() * 10), knot(0, 80, 20 + r() * 140, 6 + r() * 10)], { cut: "flat", tension: 0.55 })));
    assert.ok(endsAtStart(d.contours[0]));
  }
  assert.ok(seen >= 150 * 4);
});

test("P05 law: an open stroke with n knots has exactly 2n segments and one contour", () => {
  const r = rng(77);
  let seen = 0;
  for (let i = 0; i < 200; i++) {
    const s = randomOpenCurve(r, "c");
    const o = run(skel(s));
    assert.equal(o.contours.length, 1);
    assert.equal(o.contours[0].segments.length, 2 * s.knots.length);
    seen++;
  }
  assert.equal(seen, 200);
});

test("P08/P12 law: a ring's outer area is > 0 and its counter's is < 0, for random rings and their reversed-translated copies", () => {
  const r = rng(4242);
  for (let i = 0; i < 200; i++) {
    const s = randomRing(r, "o");
    const o = run(skel(s));
    assert.equal(o.contours.length, 2);
    assert.ok(area(o.contours[0]) > 0, `outer ${i}`);
    assert.ok(area(o.contours[1]) < 0, `counter ${i}`);
    assert.equal(o.contours[1].id, "o.counter");
    for (const c of o.contours) assert.equal(types(c), "CCCC");
  }
});

test("P08 law: an open stroke heading +x gives a counterclockwise contour (area > 0)", () => {
  const r = rng(99);
  for (let i = 0; i < 200; i++) {
    const o = run(skel(randomOpenCurve(r, "c")));
    assert.ok(area(o.contours[0]) > 0, `stroke ${i}`);
  }
});

test("P10 law: the segment-type sequence is the same for any two width assignments (including zero widths)", () => {
  const r = rng(31337);
  for (let i = 0; i < 200; i++) {
    const seed = Math.floor(r() * 1e9);
    const a = randomOpenCurve(rng(seed), "c");
    const widthsB = a.knots.map(() => (r() < 0.3 ? 0 : 1 + r() * 25));
    const b: Stroke = { ...a, knots: a.knots.map((k, j) => ({ ...k, width: widthsB[j] })) };
    assert.equal(types(run(skel(a)).contours[0]), types(run(skel(b)).contours[0]), `open ${i}`);
    const ra = randomRing(rng(seed), "o");
    const rb: Stroke = { ...ra, knots: ra.knots.map((k) => ({ ...k, width: k.width * 0.5 })) };
    const oa = run(skel(ra)), ob = run(skel(rb));
    assert.deepEqual(oa.contours.map(types), ob.contours.map(types), `ring ${i}`);
    const la = stroke("l", [knot(0, 0, 90, 5 + r() * 30), knot(0, 100, 90, 5 + r() * 30)]);
    const lb = stroke("l", [knot(0, 0, 90, 0), knot(0, 100, 90, 1)]);
    assert.equal(types(run(skel(la)).contours[0]), types(run(skel(lb)).contours[0]));
  }
});

test("P09 law: flat cuts put the end edge at the knot's y and keep the side direction", () => {
  const r = rng(555);
  let seen = 0;
  for (let i = 0; i < 200; i++) {
    let dir = 10 + r() * 160; // 10..170 degrees: |sin| >= 0.17
    if (r() < 0.5) dir += 180; // also headings pointing down
    const w = 4 + r() * 30;
    const rad = (dir * Math.PI) / 180;
    const len = 50 + r() * 100;
    const x0 = r() * 50, y0 = r() * 50;
    const a = knot(x0, y0, dir, w), b = knot(x0 + len * Math.cos(rad), y0 + len * Math.sin(rad), dir, w);
    const o = run(skel(stroke("d", [a, b], { cut: "flat" })));
    const c = o.contours[0];
    // heading down means right of travel is on the other side; in every case start and the first segment sit at the y of their knots.
    near(c.start[1], a.at[1], `start y ${i}`);
    near(c.segments[0].to[1], b.at[1], `side 1 end y ${i}`);
    near(c.segments[1].to[1], b.at[1], `cap y ${i}`);
    near(c.segments[2].to[1], a.at[1], `side 2 end y ${i}`);
    // side edges are parallel to dir
    const ex = c.segments[0].to[0] - c.start[0], ey = c.segments[0].to[1] - c.start[1];
    near(ex * Math.sin(rad) - ey * Math.cos(rad), 0, `side parallel ${i}`);
    // the horizontal cap length is width / |sin dir|
    near(Math.abs(c.segments[1].to[0] - c.segments[0].to[0]), w / Math.abs(Math.sin(rad)), `cap length ${i}`);
    seen++;
  }
  assert.equal(seen, 200);
});

test("P09 law: flat on a stroke whose end dir has |sin| < 1e-3 is always an error", () => {
  const r = rng(808);
  for (let i = 0; i < 100; i++) {
    const dir = (r() < 0.5 ? 0 : 180) + (r() - 0.5) * 0.08; // within +-0.04 degrees: |sin| < 7e-4
    const { errors } = runErr(skel(stroke("h", [knot(0, 0, 90, 10), knot(40, 40, dir, 10)], { cut: "flat", tension: 0.55 })));
    assert.ok(errors.length >= 1);
  }
});

test("P07 law: no subdivision, each side of an n-knot curve gives exactly n-1 curve segments", () => {
  const r = rng(1);
  for (let i = 0; i < 100; i++) {
    const s = randomOpenCurve(r, "c");
    const c = run(skel(s)).contours[0];
    assert.equal(c.segments.filter((x: Seg) => x.type === "curve").length, 2 * (s.knots.length - 1));
    assert.equal(c.segments.filter((x: Seg) => x.type === "line").length, 2);
  }
});

// ---------------------------------------------------------------- section 7: Part fixes (these fail until the Parts are fixed)
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
type PartDoc = { kind: string; metadata: { name: string }; spec: any };
function loadParts(file: string): Map<string, PartDoc> {
  const text = readFileSync(join(ROOT, "foundry", "parts", file), "utf8");
  const m = new Map<string, PartDoc>();
  for (const d of parseAllDocuments(text)) {
    const j = d.toJS() as PartDoc | null;
    if (j && j.kind === "Part") m.set(j.metadata.name, j);
  }
  if (m.size === 0) throw new Error(`vacuous: no Parts in ${file}`);
  return m;
}
/** Evaluate an arithmetic YAML expression (numbers, + - * /, names) with a plain scope. Not the project's evaluator. */
function arith(e: unknown, scope: Record<string, number>): number {
  if (typeof e === "number") return e;
  if (!/^[\w\s.+\-*/()]+$/.test(String(e))) throw new Error(`not simple arithmetic: ${e}`);
  const names = Object.keys(scope);
  return Number(new Function(...names, `return (${String(e)});`)(...names.map((n) => scope[n])));
}
function polygon(part: PartDoc, tokens: Record<string, number>, given: Record<string, number>): Pt[] {
  const scope: Record<string, number> = { ...tokens };
  for (const [name, p] of Object.entries<any>(part.spec.params)) {
    if (name in given) scope[name] = given[name]!;
    else if ("default" in p) scope[name] = arith(p.default, scope);
    else throw new Error(`param ${name} has no default and no value`);
  }
  return part.spec.shape.points.map((p: unknown[]) => [arith(p[0], scope), arith(p[1], scope)] as Pt);
}
function polyArea(pts: Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i] as Pt, [x2, y2] = pts[(i + 1) % pts.length] as Pt;
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

test("section 7: terminal points are counterclockwise at the default params (weight 20, shear 0): area +60", () => {
  // Defaults: reach = 0.15 * 20 = 3; shear = 0. Written points (0,10) (3,10) (3,-10) (0,-10) run clockwise (area -60); reversed they run ccw: +3*20.
  const pts = polygon(loadParts("parts.yaml").get("terminal")!, {}, { weight: 20 });
  assert.equal(pts.length, 4);
  near(polyArea(pts), 60, "terminal area");
});

test("section 7: terminal stays counterclockwise with shear 0.25 (weight 20): area +60", () => {
  // reach 3, shear*weight = 5: points are the same set as (0,-10) (8,-10) (-2,10) (0,10) in ccw order; the shoelace sum is 120, area 60.
  const pts = polygon(loadParts("parts.yaml").get("terminal")!, {}, { weight: 20, shear: 0.25 });
  near(polyArea(pts), 60, "terminal area, sheared");
});

test("section 7: spur points are counterclockwise at the defaults (stem 20, x_height 50): area +100", () => {
  // weight = stem = 20, reach = 0.2 * 50 = 10, hook = 0: triangle (0,10) (10,0) (0,-10) is clockwise written; ccw reversed: base 20 x height 10 / 2 = 100.
  const part = loadParts("ends.yaml").get("spur")!;
  near(polyArea(polygon(part, { stem: 20, x_height: 50 }, {})), 100, "spur area");
  near(polyArea(polygon(part, { stem: 20, x_height: 50 }, { hook: 4 })), 100, "spur area with hook 4");
});

test("section 7: crossbar.start dir is 0 (a port dir is the heading of the stroke)", () => {
  const part = loadParts("parts.yaml").get("crossbar")!;
  assert.equal(String(part.spec.ports.start.dir).trim(), "0");
  assert.equal(String(part.spec.ports.end.dir).trim(), "0");
});

test("section 7: arm.rise has no default, and run still has none", () => {
  const part = loadParts("strokes.yaml").get("arm")!;
  assert.equal("default" in part.spec.params.rise, false, "arm.rise must not have a default");
  assert.equal(part.spec.params.rise.type, "length");
});

test("section 7: no stroke Part that ends in cut flat gives a defaulted horizontal heading (every flat line Part's rise/to y has no default)", () => {
  // Contract 7: no Part defaults into the flat error. A flat line whose to-y is a param with a default of 0 would; check by parameter default.
  for (const file of ["parts.yaml", "strokes.yaml", "ends.yaml"]) {
    for (const [name, part] of loadParts(file)) {
      const line = part.spec.line;
      if (!line || line.cut !== "flat") continue;
      const to = line.to as unknown[];
      const y = String(to[1]).trim();
      const p = part.spec.params?.[y];
      if (p && "default" in p) assert.notEqual(String(p.default).trim(), "0", `${name}: ${y} defaults to a horizontal flat cut`);
    }
  }
});
