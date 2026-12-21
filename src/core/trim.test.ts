// Independent tests for issue #56, stage 1 (`trim`): final contract is the comment headed "Owner approved" on issue #56;
// SPEC.md sections 4, 5, 6 and 9. Written without reading the implementation. Expected values are worked out by hand
// (the arithmetic is in the comments); none was computed by running code.
//
// Notation. A line stroke goes from knot K0 to knot K1 with travel direction u = (cos d, sin d). Its width is w, h = w/2.
// SPEC 6: the right point of a knot is P + h * (sin d, -cos d) (heading dir - 90), the left point is P - h * (sin d, -cos d).
// A trim moves one side point of an end along its own rail (the line through it along u) to the target rail
// B + s v, where B = target K0 + h_t * (the named side's normal) and v is the target's direction:
//     t = cross(B - P, v) / cross(u, v),   new point = P + t u,   cross(a, b) = a.x b.y - a.y b.x.
// Units: the test flavor `pl` gives u = 10 font units, so "10 * u" is 100.
//
// Method: same as place.test.ts. A test glyph `zp` is added to a copy of the sample font and run through
// load -> bind -> place -> expand; the Outline (strokes are one contour each, ids are the instance ids) is read back.
// Contour order of an open stroke (SPEC 6): start at the right point of knot 0, right side to the right point of the
// last knot, end cap to its left point, left side back to the left point of knot 0, start cap back to the start.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";

// ---------------------------------------------------------------- the API as the tests expect it
type Pt = readonly [number, number];
interface Span { file: string; line: number; col: number; endLine: number; endCol: number }
interface Diag { severity: "error" | "warning"; span: Span; doc: string; path: string; text: string; message: string }
interface Knot { name?: string; at: Pt; dir: number; width: number }
interface Stroke { kind: "stroke"; id: string; closed: boolean; geometry: "line" | "curve"; knots: Knot[]; tension: number; cut: "square" | "flat" }
interface Skeleton { glyph: string; master: string; items: { kind: string; id: string }[] }
interface Contour { id: string; start: Pt; segments: { type: "line" | "curve"; to: Pt }[] }
interface Outline { glyph: string; master: string; contours: Contour[] }
interface F { path: string; text: string }
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  place(bound: unknown, glyph: string, master: string): { skeleton?: Skeleton; diagnostics: Diag[] };
  expand(s: Skeleton): { outline?: Outline; diagnostics: Diag[] };
  format(d: Diag): string;
}
const core = raw as unknown as Core;

// ---------------------------------------------------------------- helpers
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FONT = "first-slice";
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];
const TOL = 1e-9;
const R2 = Math.SQRT2;

function nonEmpty<T>(items: T[], what: string): T[] {
  if (items.length === 0) throw new Error(`vacuous: ${what} is empty`);
  return items;
}
const SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) =>
  nonEmpty(readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort(), `directory ${d}`)
    .map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") })));
const edit = (files: F[], path: string, from: string, to: string): F[] => {
  assert.ok(files.some((f) => f.path === path), `stale edit: no file ${path}`);
  return files.map((f) => (f.path === path ? (assert.ok(f.text.includes(from), `stale edit: "${from}" not in ${path}`), { ...f, text: f.text.replace(from, to) }) : f));
};
const errorsOf = (ds: Diag[]) => ds.filter((d) => d.severity === "error");
const show = (ds: Diag[]) => ds.map((d) => core.format(d)).join("\n");
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const part = (name: string, body: string): F => ({ path: `parts/${name}.yaml`, text: hdr("Part", name) + (body.includes("  params:") ? "" : "  params: {}\n") + body });

const TEST_PARTS: F[] = [
  { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
  // A line from (0,0) to (dx,dy), width w, square cut; `lf` is the same with a flat cut.
  part("ln", "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n    w: { type: length, default: u }\n  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n"),
  part("lf", "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n    w: { type: length, default: u }\n  line: { from: [0, 0], to: [dx, dy], width: w, cut: flat }\n"),
  // A curve (not allowed on either side of a trim in stage 1).
  part("cv", "  curve:\n    tension: 0.5\n    knots:\n      - { name: foot, at: [0, 0], dir: 90, width: u }\n      - { name: m, at: [3 * u, 4 * u], dir: 0, width: 2 * u }\n      - { name: tip, at: [6 * u, 0], dir: 270, width: u }\n"),
];

/** The test glyph "zp": one flow-style line per `use` entry. */
function zp(use: string[]): F[] {
  const text = hdr("Glyph", "zp") + "  use:\n" + use.map((u) => `    - ${u}\n`).join("") + "  spacing: { left: straight, right: straight }\n";
  let files: F[] = [...SAMPLE, ...TEST_PARTS, { path: "glyphs/zp.yaml", text }];
  files = edit(files, "fonts/first-slice.yaml", ", s, v]", ", s, v, zp]");
  files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, pl]");
  return files;
}
function bound(files: F[]): object {
  const l = core.load(files, SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  const b = core.bind(l.project, FONT);
  assert.deepEqual(errorsOf([...l.diagnostics, ...b.diagnostics]), [], `must bind:\n${show(b.diagnostics)}`);
  assert.ok(b.bound, "a Bound exists");
  return b.bound!;
}
/** Place and expand glyph zp in `master`; it must succeed. */
function build(files: F[], master = "regular"): { sk: Skeleton; out: Outline } {
  const p = core.place(bound(files), "zp", master);
  assert.deepEqual(errorsOf(p.diagnostics), [], `place must succeed:\n${show(p.diagnostics)}`);
  assert.ok(p.skeleton, "a skeleton exists");
  const e = core.expand(p.skeleton!);
  assert.deepEqual(errorsOf(e.diagnostics), [], `expand must succeed:\n${show(e.diagnostics)}`);
  assert.ok(e.outline, "an outline exists");
  return { sk: p.skeleton!, out: e.outline! };
}
/** Every error from every stage (load, bind, place, expand) for zp in `master`, one string each (formatted text plus message). */
function allErrors(files: F[], master = "regular"): string[] {
  const l = core.load(files, SCHEMA);
  const all: Diag[] = [...l.diagnostics];
  if (l.project) {
    const b = core.bind(l.project, FONT);
    all.push(...b.diagnostics);
    if (b.bound) {
      const p = core.place(b.bound, "zp", master);
      all.push(...p.diagnostics);
      if (p.skeleton) all.push(...core.expand(p.skeleton).diagnostics);
    }
  }
  const out = errorsOf(all).map((d) => `${core.format(d)} | ${d.message}`);
  // `trim` must be an accepted key: an error that only says the key is unknown does not count as the error under test.
  assert.ok(!out.some((e) => /additional properties \(trim\)/.test(e)), `the schema must accept the key trim:\n${out.join("\n")}`);
  return out;
}
const near = (got: number, want: number, what: string, tol = TOL) => assert.ok(Math.abs(got - want) <= tol, `${what}: expected ${want}, got ${got}`);
const contour = (o: Outline, id: string): Contour => {
  const c = o.contours.find((x) => x.id === id);
  assert.ok(c, `no contour "${id}" (has ${o.contours.map((x) => x.id).join(", ")})`);
  return c!;
};
/** A contour of straight lines: `start`, then each `to` in order. */
function lines(c: Contour, start: Pt, tos: Pt[], tol = TOL): void {
  near(c.start[0], start[0], `${c.id} start.x`, tol);
  near(c.start[1], start[1], `${c.id} start.y`, tol);
  assert.equal(c.segments.length, tos.length, `${c.id}: segment count`);
  tos.forEach((p, i) => {
    assert.equal(c.segments[i]!.type, "line", `${c.id}[${i}] is a line`);
    near(c.segments[i]!.to[0], p[0], `${c.id}[${i}].x`, tol);
    near(c.segments[i]!.to[1], p[1], `${c.id}[${i}].y`, tol);
  });
}
const shapeOf = (o: Outline) => o.contours.map((c) => `${c.id}:${c.segments.map((s) => s.type).join(",")}`);

// ================================================================ the L corner (a miter is two trims)
// H: centerline from (-60,0) to (100,0), width 100 (h = 50). V: from (0,-60) to (0,100), width 100.
// H travels +x: u = (1,0); right normal (0,-1), so H.right is the line y = -50 and H.left is y = +50.
// V travels +y: u = (0,1); right normal (1,0), so V.right is x = +50 and V.left is x = -50.
// Trim H's start to V.left. Target: B = (0,-60) + 50*(-1,0) = (-50,-60), v = (0,1); cross(u,v) = 1*1 - 0*0 = 1.
//   H right point P = (-60,-50): B-P = (10,-10); cross((10,-10),(0,1)) = 10*1 - (-10)*0 = 10; t = 10; new = (-50,-50).
//   H left point  P = (-60, 50): B-P = (10,-110); cross = 10;                              t = 10; new = (-50, 50).
// Trim V's start to H.right. Target: B = (-60,0) + 50*(0,-1) = (-60,-50), v = (1,0); cross(u,v) = 0*0 - 1*1 = -1.
//   V right point P = (50,-60):  B-P = (-110,10); cross((-110,10),(1,0)) = -110*0 - 10*1 = -10; t = -10/-1 = 10; new = (50,-50).
//   V left point  P = (-50,-60): B-P = (-10,10);  cross = -10;                                  t = 10;         new = (-50,-50).
// The outer corner of the L is (-50,-50): both strokes pass through it. The hits lie inside the target rail segments
// (V.left spans y -60..100, H.right spans x -60..100), which the contract requires.
const L_USE_HV = [
  "{ id: h, part: ln, with: { dx: 16 * u, w: 10 * u }, at: [-6 * u, 0], trim: [{ end: start, to: v.left }] }",
  "{ id: v, part: ln, with: { dy: 16 * u, w: 10 * u }, at: [0, -6 * u], trim: [{ end: start, to: h.right }] }",
];
const L_USE_VH = [L_USE_HV[1]!, L_USE_HV[0]!];
function checkL(out: Outline) {
  // H: start = right point of knot 0 (trimmed), then right side to (100,-50), end cap to (100,50), left side to the trimmed left point, start cap back.
  lines(contour(out, "h"), [-50, -50], [[100, -50], [100, 50], [-50, 50], [-50, -50]]);
  // V: start (50,-50); right side to (50,100); end cap to (-50,100); left side to (-50,-50); start cap back to (50,-50).
  lines(contour(out, "v"), [50, -50], [[50, 100], [-50, 100], [-50, -50], [50, -50]]);
}
test("trim: an L corner of two bars, each trimmed to the other (a miter), gives the exact outer corner (-50,-50)", () => {
  checkL(build(zp(L_USE_HV)).out);
});
test("trim: the same L corner with the instances listed the other way round gives the same contours (rails never move, so order is irrelevant)", () => {
  checkL(build(zp(L_USE_VH)).out);
});
test("trim: a trim changes no point count, segment type or order (F01 within one master)", () => {
  const plain = build(zp(L_USE_HV.map((u) => u.replace(/, trim: \[.*\] \}$/, " }")))).out;
  const trimmed = build(zp(L_USE_HV)).out;
  assert.deepEqual(shapeOf(trimmed), shapeOf(plain));
  assert.equal(trimmed.contours.length, 2);
});

// ================================================================ T-joins: a diagonal ends on the underside of a bar (one trim)
// The bar travels +x, so bar.right is its underside.
// -------- 45 degrees. Bar: from (-100,100) to (200,100), width 40 (h = 20): underside y = 80, B = (-100,80), v = (1,0).
// D: from (0,0) to (100,100), width 20 (h = 10), s = sqrt(2)/2: u = (s,s), right normal (sin45,-cos45) = (s,-s).
// cross(a,v) with v = (1,0) is -a.y, and cross(u,v) = u.x*0 - u.y*1 = -s, so t = a.y / s where a = B - P.
//   right point P = (100+10s, 100-10s): a.y = 80-100+10s = -20+10s; t = -20/s + 10 = -20*sqrt2 + 10;
//        t*s = -20 + 10s; new = (100+10s-20+10s, 100-10s-20+10s) = (80+20s, 80) = (80+10*sqrt2, 80).
//   left  point P = (100-10s, 100+10s): a.y = -20-10s; t = -20*sqrt2 - 10; t*s = -20-10s;
//        new = (100-10s-20-10s, 100+10s-20-10s) = (80-20s, 80) = (80-10*sqrt2, 80).
// Contour: start = right point of knot 0 = (10s,-10s) = (5*sqrt2, -5*sqrt2); right side to the trimmed right point;
// end cap to the trimmed left point; left side to knot 0's left point (-5*sqrt2, 5*sqrt2); start cap back.
test("trim: a 45 degree diagonal trimmed to the underside of a bar ends flat on y = 80 at x = 80 +- 10*sqrt(2)", () => {
  const { out } = build(zp([
    "{ id: bar, part: ln, with: { dx: 30 * u, w: 4 * u }, at: [-10 * u, 10 * u] }",
    "{ id: d, part: ln, with: { dx: 10 * u, dy: 10 * u, w: 2 * u }, trim: [{ end: end, to: bar.right }] }",
  ]));
  lines(contour(out, "d"), [5 * R2, -5 * R2], [[80 + 10 * R2, 80], [80 - 10 * R2, 80], [-5 * R2, 5 * R2], [5 * R2, -5 * R2]]);
  // The bar itself is untouched: right side y=80 and left side y=120.
  lines(contour(out, "bar"), [-100, 80], [[200, 80], [200, 120], [-100, 120], [-100, 80]]);
});
// -------- A 3-4-5 angle (cos = 0.6, sin = 0.8; exact in decimals). Bar: y = 80, from (-100,80) to (200,80), width 20: underside y = 70.
// D: from (0,0) to (60,80), width 20 (h = 10): u = (0.6,0.8), right normal (0.8,-0.6). Length 100.
// End knot (60,80): right point (68,74), left point (52,86). B = (-100,70), v = (1,0), cross(u,v) = 0.6*0 - 0.8*1 = -0.8.
//   right: a = B-P = (-168,-4), cross(a,v) = a.x*0 - a.y*1 = 4, t = 4/-0.8 = -5   -> (68-3, 74-4)  = (65, 70)
//   left:  a = B-P = (-152,-16), cross(a,v) = 16, t = 16/-0.8 = -20              -> (52-12, 86-16) = (40, 70)
// Contour: start (8,-6); to (65,70); to (40,70); to (-8,6); back to (8,-6).
const T345 = [
  "{ id: bar, part: ln, with: { dx: 30 * u, w: 2 * u }, at: [-10 * u, 8 * u] }",
  "{ id: d, part: ln, with: { dx: 6 * u, dy: 8 * u, w: 2 * u }, trim: [{ end: end, to: bar.right }] }",
];
test("trim: a 3-4-5 diagonal trimmed to the underside of a bar (one trim) lands at (65,70) and (40,70)", () => {
  lines(contour(build(zp(T345)).out, "d"), [8, -6], [[65, 70], [40, 70], [-8, 6], [8, -6]]);
});
test("trim: a flat cut at the trimmed end is replaced (straight cap between the trimmed points); the other end keeps its flat cut", () => {
  // Same as above with a flat cut. Untrimmed start end: the side points slide along u until y = 0 (SPEC 6):
  //   right (8,-6): t = 6/0.8 = 7.5 -> (8+4.5, 0) = (12.5, 0);  left (-8,6): t = -7.5 -> (-8-4.5, 0) = (-12.5, 0).
  const { out } = build(zp([T345[0]!, T345[1]!.replace("part: ln", "part: lf")]));
  lines(contour(out, "d"), [12.5, 0], [[65, 70], [40, 70], [-12.5, 0], [12.5, 0]]);
});
// -------- 60 degrees. D: from (0,0) to (50, S) with S = 100*sin60 = 50*sqrt3 = 86.6025403784 (the glyph says 10*u*sin(60), and
// trig results are rounded to 9 decimals, so the inputs are within 4e-8 of exact: this test uses tolerance 1e-6).
// Bar: centerline y = S, width 40: underside y = S - 20. D width 20 (h = 10), sin = sqrt3/2, cos = 1/2, right normal (sin,-cos) = (sqrt3/2,-1/2).
//   right point P = (50 + 5*sqrt3, S - 5): reach y = S-20: t = (-15)/(sqrt3/2) = -10*sqrt3; x = 50 + 5*sqrt3 + t/2 = 50 + 5*sqrt3 - 5*sqrt3 = 50.
//   left  point P = (50 - 5*sqrt3, S + 5): t = (-25)/(sqrt3/2) = -50/sqrt3; x = 50 - 5*sqrt3 - 25/sqrt3 = 50 - 5*sqrt3 - 25*sqrt3/3 = 50 - 40*sqrt3/3.
test("trim: a 60 degree diagonal trimmed to the underside of a bar lands at x = 50 and x = 50 - 40*sqrt(3)/3 on y = 50*sqrt(3) - 20", () => {
  const S = 50 * Math.sqrt(3);
  const { out } = build(zp([
    "{ id: bar, part: ln, with: { dx: 30 * u, w: 4 * u }, at: [-10 * u, 10 * u * sin(60)] }",
    "{ id: d, part: ln, with: { dx: 10 * u * cos(60), dy: 10 * u * sin(60), w: 2 * u }, trim: [{ end: end, to: bar.right }] }",
  ]));
  const c = contour(out, "d");
  const left = 50 - (40 * Math.sqrt(3)) / 3;
  // start point: right point of knot 0 = 10*(sin60, -cos60) = (5*sqrt3, -5); left point (-5*sqrt3, 5).
  lines(c, [5 * Math.sqrt(3), -5], [[50, S - 20], [left, S - 20], [-5 * Math.sqrt(3), 5], [5 * Math.sqrt(3), -5]], 1e-6);
});

// ================================================================ both ends of one stroke
// Bars lo (y = 0) and hi (y = 80), each from (-100,..) to (200,..), width 20 (h = 10). lo.left (its top side, travelling +x) is y = 10;
// hi.right (its underside) is y = 70. D: (0,0) -> (60,80), width 20, u = (0.6,0.8), right normal (0.8,-0.6).
// Start, to lo.left (y = 10):  right (8,-6): t = 16/0.8 = 20 -> (8+12, 10) = (20,10);  left (-8,6): t = 4/0.8 = 5 -> (-8+3, 10) = (-5,10).
// End, to hi.right (y = 70):   right (68,74): t = -5 -> (68-3, 70) = (65,70);          left (52,86): t = -20 -> (52-12, 70) = (40,70).
// Checks: every hit is inside its target's rail segment (x in -100..200); the stroke is 100 long, so the new start (t <= 20)
// is still before the new end (at 100 - 5 and 100 - 20 along the rails).
test("trim: both ends of one stroke trimmed (two entries in the list)", () => {
  const { out } = build(zp([
    "{ id: lo, part: ln, with: { dx: 30 * u, w: 2 * u }, at: [-10 * u, 0] }",
    "{ id: hi, part: ln, with: { dx: 30 * u, w: 2 * u }, at: [-10 * u, 8 * u] }",
    "{ id: d, part: ln, with: { dx: 6 * u, dy: 8 * u, w: 2 * u }, trim: [{ end: start, to: lo.left }, { end: end, to: hi.right }] }",
  ]));
  lines(contour(out, "d"), [20, 10], [[65, 70], [40, 70], [-5, 10], [20, 10]]);
});
test("trim: the order of the entries in the trim list does not matter", () => {
  const a = build(zp([
    "{ id: lo, part: ln, with: { dx: 30 * u, w: 2 * u }, at: [-10 * u, 0] }",
    "{ id: hi, part: ln, with: { dx: 30 * u, w: 2 * u }, at: [-10 * u, 8 * u] }",
    "{ id: d, part: ln, with: { dx: 6 * u, dy: 8 * u, w: 2 * u }, trim: [{ end: end, to: hi.right }, { end: start, to: lo.left }] }",
  ])).out;
  lines(contour(a, "d"), [20, 10], [[65, 70], [40, 70], [-5, 10], [20, 10]]);
});

// ================================================================ flip and `at` (trims work in glyph coordinates, after place)
// Bar: y = 80, from (-100,80) to (200,80), width 20: underside y = 70 (v = (1,0), B = (-100,70)).
// D: part from (0,0) to (60,80), flipped horizontally (x -> -x, dir 53.13 -> 180 - 53.13 = 126.87) then placed at (100,0):
//   knots (100,0) -> (40,80); u = (-0.6,0.8); right normal (sin d, -cos d) = (0.8, 0.6) (sin126.87 = 0.8, cos126.87 = -0.6).
//   end knot (40,80): right point (48,86): t = (70-86)/0.8 = -20 -> x = 48 + (-20)(-0.6) = 60 -> (60,70).
//                     left  point (32,74): t = (70-74)/0.8 = -5  -> x = 32 + (-5)(-0.6)  = 35 -> (35,70).
//   start knot (100,0): right point (108,6), left point (92,-6).
// Contour: start (108,6); to (60,70); to (35,70); to (92,-6); back to (108,6).
test("trim: with flip and an `at` offset the trim is computed on the placed stroke", () => {
  const { out } = build(zp([
    "{ id: bar, part: ln, with: { dx: 30 * u, w: 2 * u }, at: [-10 * u, 8 * u] }",
    "{ id: d, part: ln, with: { dx: 6 * u, dy: 8 * u, w: 2 * u }, at: [10 * u, 0], flip: horizontal, trim: [{ end: end, to: bar.right }] }",
  ]));
  lines(contour(out, "d"), [108, 6], [[60, 70], [35, 70], [92, -6], [108, 6]]);
});
test("trim: `end` means the last knot of the stroke as placed, also after a flip (a single-axis flip keeps an open stroke's knot order)", () => {
  // Same D flipped, trimming `start` (knot 0 at (100,0)) to a bar whose top side is y = 10 (lo, width 20, y = 0).
  // right (108,6): t = (10-6)/0.8 = 5 -> x = 108 + 5(-0.6) = 105 -> (105,10);  left (92,-6): t = 16/0.8 = 20 -> x = 92 - 12 = 80 -> (80,10).
  // The end knot (40,80) is untouched: right (48,86), left (32,74).
  const { out } = build(zp([
    "{ id: lo, part: ln, with: { dx: 30 * u, w: 2 * u }, at: [-10 * u, 0] }",
    "{ id: d, part: ln, with: { dx: 6 * u, dy: 8 * u, w: 2 * u }, at: [10 * u, 0], flip: horizontal, trim: [{ end: start, to: lo.left }] }",
  ]));
  lines(contour(out, "d"), [105, 10], [[48, 86], [32, 74], [80, 10], [105, 10]]);
});

// ================================================================ four masters: same structure, widths differ
// The glyph uses the token `stem` as width, which differs per master (SPEC 3 tokens). H runs (-300,0) to (400,0), V runs (0,-300) to (0,400).
// With w = stem and h = w/2 the L corner is as above with 50 replaced by h: the outer corner is (-h,-h) and
//   H: start (-h,-h); (400,-h); (400,h); (-h,h); back to (-h,-h).     V: start (h,-h); (h,400); (-h,400); (-h,-h); back to (h,-h).
// h is read from the placed skeleton (the width of knot 0), so this checks the trim arithmetic, not the token's value.
const MASTER_USE = [
  "{ id: h, part: ln, with: { dx: 70 * u, w: stem }, at: [-30 * u, 0], trim: [{ end: start, to: v.left }] }",
  "{ id: v, part: ln, with: { dy: 70 * u, w: stem }, at: [0, -30 * u], trim: [{ end: start, to: h.right }] }",
];
test("trim: all four masters give the same contours, point counts and segment types although the widths differ (F01), and each master's corner is exact", () => {
  const files = zp(MASTER_USE);
  const widths: number[] = [];
  const shapes = MASTERS.map((m) => {
    const { sk, out } = build(files, m);
    const hItem = sk.items.find((i) => i.id === "h") as unknown as Stroke;
    const w = hItem.knots[0]!.width;
    widths.push(w);
    const hh = w / 2;
    lines(contour(out, "h"), [-hh, -hh], [[400, -hh], [400, hh], [-hh, hh], [-hh, -hh]]);
    lines(contour(out, "v"), [hh, -hh], [[hh, 400], [-hh, 400], [-hh, -hh], [hh, -hh]]);
    return shapeOf(out);
  });
  for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0]);
  assert.ok(new Set(widths).size > 1, `the masters must have different widths to make this test mean something, got ${widths.join(", ")}`);
});

// ================================================================ determinism (rule 8)
test("trim: the same input gives identical output, from two separate binds", () => {
  const run = () => JSON.stringify(build(zp([...L_USE_HV, ...T345.map((u) => u.replace("id: bar", "id: bar2").replace("id: d,", "id: d2,").replace("bar.right", "bar2.right"))]), "bold").out);
  assert.equal(run(), run());
});

// ================================================================ errors (contract item 6). Each names glyph, instance, end and master; all are reported.
// Base instances for the error cases. `bar`: from (-100,100) to (200,100), width 20. Strokes below are 3-4-5 diagonals from (0,0) to (60,80).
const DG = "part: ln, with: { dx: 6 * u, dy: 8 * u, w: 2 * u }";
const BAR = "{ id: bar, part: ln, with: { dx: 30 * u, w: 2 * u }, at: [-10 * u, 10 * u] }";
const mentions = (errs: string[], ...needles: string[]) => errs.some((e) => needles.every((n) => e.includes(n)));

test("trim errors: a target instance that does not exist is an error naming glyph zp, instance, end and master", () => {
  const errs = allErrors(zp([BAR, `{ id: e1, ${DG}, trim: [{ end: end, to: nosuch.right }] }`]), "bold");
  assert.ok(errs.length >= 1, "an error is reported");
  assert.ok(mentions(errs, "zp", "e1", "nosuch"), errs.join("\n"));
});
test("trim errors: a stroke trimmed to itself is an error naming the instance", () => {
  const errs = allErrors(zp([BAR, `{ id: e2, ${DG}, trim: [{ end: end, to: e2.right }] }`]), "bold");
  assert.ok(mentions(errs, "zp", "e2"), errs.join("\n"));
});
test("trim errors: a side other than left or right is an error", () => {
  const errs = allErrors(zp([BAR, `{ id: e3, ${DG}, trim: [{ end: end, to: bar.middle }] }`]), "bold");
  assert.ok(errs.length >= 1, "an error is reported");
});

// Instances that each break one rule. `par` is parallel to the diagonals (also 3-4-5), 20 wide, from (50,0) to (110,80).
const PAR = `{ id: par, ${DG}, at: [5 * u, 0] }`;
// `sv` is a short vertical bar from (300,0) to (300,20), so any hit of a diagonal's rail on its left side (x = 290) is far outside y in 0..20.
const SV = "{ id: sv, part: ln, with: { dy: 2 * u, w: 2 * u }, at: [30 * u, 0] }";
// `vb` is a tall vertical bar x = 100 (left rail x = 90), y -100..300. A diagonal's start rail hits x = 90 at t = (90-8)/0.6 = 136.7 along
// the rail, past the stroke's other end (the stroke is 100 long), so the trimmed start would sit beyond the end.
const VB = "{ id: vb, part: ln, with: { dy: 40 * u, w: 2 * u }, at: [10 * u, -10 * u] }";
const CX = "{ id: cvx, part: cv, at: [0, 20 * u] }";
const GROUP = [
  BAR, PAR, SV, VB, CX,
  `{ id: e_par, ${DG}, at: [0, -20 * u], trim: [{ end: start, to: par.left }] }`,
  `{ id: e_range, ${DG}, trim: [{ end: end, to: sv.left }] }`,
  `{ id: e_invert, ${DG}, trim: [{ end: start, to: vb.left }] }`,
  `{ id: e_ctarget, ${DG}, trim: [{ end: end, to: cvx.left }] }`,
  "{ id: e_cself, part: cv, at: [0, 0], trim: [{ end: end, to: bar.right }] }",
  `{ id: e_twice, ${DG}, trim: [{ end: end, to: bar.right }, { end: end, to: bar.left }] }`,
];
test("trim errors: every broken rule is reported in one run, each naming its instance (and the master); nothing is left out", () => {
  const errs = allErrors(zp(GROUP), "bold-condensed");
  for (const id of ["e_par", "e_range", "e_invert", "e_ctarget", "e_cself", "e_twice"]) assert.ok(mentions(errs, "zp", id, "bold-condensed"), `no error naming ${id} and the master:\n${errs.join("\n")}`);
});
test("trim errors: a parallel target is an error that names the end (start)", () => {
  const errs = allErrors(zp([PAR, `{ id: e_par, ${DG}, at: [0, -20 * u], trim: [{ end: start, to: par.left }] }`]), "regular");
  assert.ok(mentions(errs, "zp", "e_par", "start", "regular"), errs.join("\n"));
});
test("trim errors: a hit outside the target's own rail segment is an error", () => {
  const errs = allErrors(zp([SV, `{ id: e_range, ${DG}, trim: [{ end: end, to: sv.left }] }`]), "regular");
  assert.ok(mentions(errs, "zp", "e_range", "end", "regular"), errs.join("\n"));
});
test("trim errors: a trimmed end that would land at or beyond the stroke's other end is an error", () => {
  const errs = allErrors(zp([VB, `{ id: e_invert, ${DG}, trim: [{ end: start, to: vb.left }] }`]), "regular");
  assert.ok(mentions(errs, "zp", "e_invert", "start", "regular"), errs.join("\n"));
});
test("trim errors: a curve target, and a trim on a curve stroke, are errors that say curves are stage 2", () => {
  const a = allErrors(zp([CX, `{ id: e_ctarget, ${DG}, trim: [{ end: end, to: cvx.left }] }`]), "regular");
  assert.ok(mentions(a, "e_ctarget", "stage 2"), a.join("\n"));
  const b = allErrors(zp([BAR, "{ id: e_cself, part: cv, at: [0, 0], trim: [{ end: end, to: bar.right }] }"]), "regular");
  assert.ok(mentions(b, "e_cself", "stage 2"), b.join("\n"));
});
test("trim errors: the same end trimmed twice is an error naming the end", () => {
  const errs = allErrors(zp([BAR, `{ id: e_twice, ${DG}, trim: [{ end: end, to: bar.right }, { end: end, to: bar.left }] }`]), "regular");
  assert.ok(mentions(errs, "zp", "e_twice", "end", "regular"), errs.join("\n"));
});
test("trim errors: a hit that is in range in one master but not in another is an error only in that master, and names it", () => {
  // H: y = 50 from (-60,50) to (100,50), width = stem. V: from (0,0) to (0,100), width 20, so V.left is x = -10. H's rails are y = 50 +- stem/2;
  // their hits on V.left must lie in V.left's span y = 0..100, so it needs stem <= 100. regular has a stem under 100 (0.168 * 520 * 1.08 = 94.3 at most);
  // bold has 0.29 * 500 or more = 145+, which fails. (bold's stem is set by flavors/bold.yaml.)
  const files = zp([
    "{ id: v, part: ln, with: { dy: 10 * u, w: 2 * u }, at: [0, 0] }",
    "{ id: h, part: ln, with: { dx: 16 * u, w: stem }, at: [-6 * u, 5 * u], trim: [{ end: start, to: v.left }] }",
  ]);
  assert.deepEqual(allErrors(files, "regular"), []);
  const errs = allErrors(files, "bold");
  assert.ok(mentions(errs, "zp", "h", "start", "bold"), errs.join("\n"));
});

// ================================================================ schema: the `trim` key
const SCHEMA_CASES = nonEmpty(parse(readFileSync(join(ROOT, "fixtures/trim-invalid.yaml"), "utf8")) as { file: string; replace: string; by: string; message: string }[], "fixtures/trim-invalid.yaml");
for (const c of SCHEMA_CASES)
  test(`fixtures/trim-invalid.yaml: ${c.message} (${c.by.slice(c.by.indexOf("trim"))})`, () => {
    const files = edit(SAMPLE, c.file, c.replace, c.by);
    const l = core.load(files, SCHEMA);
    const errs = errorsOf(l.diagnostics).map((d) => core.format(d));
    assert.ok(errs.some((e) => e.includes(c.message)), `expected an error containing "${c.message}", got:\n${errs.join("\n") || "(none)"}`);
  });
test("trim schema: a well-formed trim list (one entry, and two entries) loads without errors; the key is optional", () => {
  for (const by of [
    "with: { run: spread }, trim: [{ end: end, to: left.right }] }",
    "with: { run: spread }, trim: [{ end: start, to: left.left }, { end: end, to: left.right }] }",
  ]) {
    const l = core.load(edit(SAMPLE, "glyphs/v.yaml", "with: { run: spread } }", by), SCHEMA);
    assert.deepEqual(errorsOf(l.diagnostics).map((d) => core.format(d)), [], by);
    assert.ok(l.project, "a project is returned");
  }
  assert.deepEqual(errorsOf(core.load(SAMPLE, SCHEMA).diagnostics), [], "the sample without trim still loads");
});
