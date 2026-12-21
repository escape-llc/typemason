// Independent tests for issue #56, stage 1b (`reach: line` and flat-line targets of `trim`): the contract is the comment
// headed "Contract for stage 1b" on issue #56 (on top of the stage 1 contract, PR #65); SPEC.md sections 4, 5, 6 and 9.
// Written without reading the implementation. Expected values are worked out by hand (the arithmetic is in the comments);
// none was computed by running code.
//
// Notation (as in trim.test.ts). A line stroke goes from knot K0 to knot K1 with travel direction u = (cos d, sin d), width w, h = w/2.
// SPEC 6: the right point of a knot is P + h * (sin d, -cos d), the left point is P - h * (sin d, -cos d).
// Stage 1: a trim moves a side point P along its own rail (the line through P along u) to the target rail B + s v:
//     t = cross(B - P, v) / cross(u, v),   new point = P + t u,   cross(a, b) = a.x b.y - a.y b.x.
// Stage 1b: `reach: line` drops the range check on the target (the rail is an infinite line). A flat target `{ y: c }` is the
// horizontal line y = c: t = (c - P.y) / u.y, new point = P + t u (and `{ x: c }`: t = (c - P.x) / u.x).
// Units: the test flavor `pl` gives u = 10 font units (upm 1000), so "10 * u" is 100.
//
// Method: same as trim.test.ts. A test glyph `zp` is added to a copy of the sample font and run through
// load -> bind -> place -> expand; the Outline is read back. Contour order of an open stroke (SPEC 6): start at the right point
// of knot 0, right side to the right point of the last knot, end cap to its left point, left side back to the left point of knot 0,
// start cap back to the start.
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
const R3 = Math.sqrt(3);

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
  // A curve (not allowed on either side of a trim in stages 1 and 1b).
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
  // The 1b keys must be accepted: an error that only says a key is unknown does not count as the error under test.
  assert.ok(!out.some((e) => /additional properties \((trim|reach|x|y)\)/.test(e)), `the schema must accept trim, reach and flat x/y targets:\n${out.join("\n")}`);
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
const mentions = (errs: string[], ...needles: string[]) => errs.some((e) => needles.every((n) => e.includes(n)));

// ================================================================ reach: line, the L corner without overhang
// H: centerline (0,0) -> (100,0), width 100 (h = 50). V: (0,0) -> (0,100), width 100. They meet exactly at their ends.
// Trim H's start to V.left. V travels +y, so V.left is x = -50: B = (0,0) + 50*(-1,0) = (-50,0), v = (0,1). H: u = (1,0), cross(u,v) = 1.
//   H right point P = (0,-50): B-P = (-50,50); cross((-50,50),(0,1)) = -50*1 - 50*0 = -50; t = -50; new = (-50,-50).
//   H left  point P = (0, 50): B-P = (-50,-50); cross = -50;                              t = -50; new = (-50, 50).
// Trim V's start to H.right. H.right is y = -50: B = (0,0) + 50*(0,-1) = (0,-50), v = (1,0). V: u = (0,1), cross(u,v) = 0*0 - 1*1 = -1.
//   V right point P = (50,0):  B-P = (-50,-50); cross((-50,-50),(1,0)) = -50*0 - (-50)*1 = 50; t = 50/-1 = -50; new = (50,-50).
//   V left  point P = (-50,0): B-P = (50,-50);  cross = 0 - (-50)*1 = 50;                      t = -50;         new = (-50,-50).
// The hits are at y = -50 on V.left (V's rail spans y 0..100) and x = -50 on H.right (spans x 0..100): both OUTSIDE the target
// rail segments, so the default (`segment`) errors and `reach: line` is needed. The outer corner is (-50,-50).
// Each stroke moves backwards only (t = -50), so neither is inverted (the strokes are 100 long).
const lcorner = (hr: string, vr: string) => [
  `{ id: hbar, part: ln, with: { dx: 10 * u, w: 10 * u }, trim: [{ end: start, to: vbar.left${hr} }] }`,
  `{ id: vbar, part: ln, with: { dy: 10 * u, w: 10 * u }, trim: [{ end: start, to: hbar.right${vr} }] }`,
];
function checkL(out: Outline) {
  lines(contour(out, "hbar"), [-50, -50], [[100, -50], [100, 50], [-50, 50], [-50, -50]]);
  lines(contour(out, "vbar"), [50, -50], [[50, 100], [-50, 100], [-50, -50], [50, -50]]);
}
test("trim reach: two `reach: line` trims make an exact miter at (-50,-50) where the bars meet with no overhang", () => {
  checkL(build(zp(lcorner(", reach: line", ", reach: line"))).out);
});
test("trim reach: the same miter with the instances listed the other way round gives the same contours (order independent)", () => {
  const [h, v] = lcorner(", reach: line", ", reach: line");
  checkL(build(zp([v!, h!])).out);
});
test("trim reach: the same hit is an error under the default (segment) and under an explicit `reach: segment`, each naming glyph, instance, end and master", () => {
  for (const r of ["", ", reach: segment"]) {
    const errs = allErrors(zp(lcorner(r, r)), "bold");
    assert.ok(mentions(errs, "zp", "hbar", "start", "bold"), `hbar, reach "${r}":\n${errs.join("\n")}`);
    assert.ok(mentions(errs, "zp", "vbar", "start", "bold"), `vbar, reach "${r}":\n${errs.join("\n")}`);
  }
});
test("trim reach: with `reach: line` on hbar only, vbar (default reach) is still an error naming it, its end and the master", () => {
  const errs = allErrors(zp(lcorner(", reach: line", "")), "regular");
  assert.ok(mentions(errs, "zp", "vbar", "start", "regular"), errs.join("\n"));
});
test("trim reach: the default `segment` is unchanged for a hit inside the target: same contours with no reach, `reach: segment` and `reach: line`", () => {
  // H from (-60,0) to (100,0), V from (0,-60) to (0,100), widths 100 (the stage 1 L corner): the hits are y = -50 (inside V.left's -60..100)
  // and x = -50 (inside H.right's -60..100), and the miter corner is (-50,-50), the same arithmetic as above with P shifted by -60
  // (H right P = (-60,-50), B = (-50,-60), v = (0,1): B-P = (10,-10), cross = 10, t = 10; V right P = (50,-60), B = (-60,-50), v = (1,0): B-P = (-110,10), cross = -10, t = 10).
  const use = (r: string) => [
    `{ id: hbar, part: ln, with: { dx: 16 * u, w: 10 * u }, at: [-6 * u, 0], trim: [{ end: start, to: vbar.left${r} }] }`,
    `{ id: vbar, part: ln, with: { dy: 16 * u, w: 10 * u }, at: [0, -6 * u], trim: [{ end: start, to: hbar.right${r} }] }`,
  ];
  const a = build(zp(use(""))).out;
  const b = build(zp(use(", reach: segment"))).out;
  const c = build(zp(use(", reach: line"))).out;
  lines(contour(a, "hbar"), [-50, -50], [[100, -50], [100, 50], [-50, 50], [-50, -50]]);
  lines(contour(a, "vbar"), [50, -50], [[50, 100], [-50, 100], [-50, -50], [50, -50]]);
  assert.deepEqual(JSON.stringify(b), JSON.stringify(a));
  assert.deepEqual(JSON.stringify(c), JSON.stringify(a));
});

// ================================================================ reach: line, diagonals on the underside of a short bar
// -------- 45 degrees (same numbers as the stage 1 test, but the bar ends at x = 50, so the hits are outside its rail segment).
// Bar: from (-100,100) to (50,100), width 40 (h = 20); bar.right (its underside) is y = 80, B = (-100,80), v = (1,0), rail x in -100..50.
// D: (0,0) -> (100,100), width 20 (h = 10), s = sqrt(2)/2: u = (s,s), right normal (s,-s).
//   cross(a,v) = -a.y; cross(u,v) = -s; t = a.y / s with a = B - P.
//   right point P = (100+10s, 100-10s): a.y = -20+10s; t*s = -20 + 10s; new = (80+20s, 80) = (80+10*sqrt2, 80)  [x = 94.14 > 50: outside]
//   left  point P = (100-10s, 100+10s): a.y = -20-10s; t*s = -20 - 10s; new = (80-20s, 80) = (80-10*sqrt2, 80)  [x = 65.86 > 50: outside]
// Inversion check: t is -18.3 and -34.1 (moving back along u) and D is 141.4 long: the end stays beyond the start.
const BAR_SHORT45 = "{ id: bar, part: ln, with: { dx: 15 * u, w: 4 * u }, at: [-10 * u, 10 * u] }";
const D45 = (r: string) => `{ id: diag, part: ln, with: { dx: 10 * u, dy: 10 * u, w: 2 * u }, trim: [{ end: end, to: bar.right${r} }] }`;
test("trim reach: a 45 degree diagonal trimmed with `reach: line` to the underside of a bar it overshoots ends flat on y = 80 at x = 80 +- 10*sqrt(2)", () => {
  const { out } = build(zp([BAR_SHORT45, D45(", reach: line")]));
  lines(contour(out, "diag"), [5 * R2, -5 * R2], [[80 + 10 * R2, 80], [80 - 10 * R2, 80], [-5 * R2, 5 * R2], [5 * R2, -5 * R2]]);
  lines(contour(out, "bar"), [-100, 80], [[50, 80], [50, 120], [-100, 120], [-100, 80]]);
});
test("trim reach: the same 45 degree trim without reach is an error (the hit is outside the bar's rail), naming d, end and the master", () => {
  const errs = allErrors(zp([BAR_SHORT45, D45("")]), "condensed");
  assert.ok(mentions(errs, "zp", "diag","end", "condensed"), errs.join("\n"));
});
// -------- 60 degrees. D: (0,0) -> (50, S), S = 50*sqrt3 = 86.6025. Bar centerline y = S, width 40, underside y = S - 20, from x = -100 to 0.
// D width 20 (h = 10), sin = sqrt3/2, cos = 1/2, right normal (sin,-cos) = (sqrt3/2,-1/2). Rails reach y = S-20:
//   right point P = (50 + 5*sqrt3, S - 5): t = (-15)/(sqrt3/2) = -10*sqrt3; x = P.x + t/2 = 50 + 5*sqrt3 - 5*sqrt3 = 50   [outside bar x <= 0]
//   left  point P = (50 - 5*sqrt3, S + 5): t = (-25)/(sqrt3/2) = -50/sqrt3; x = 50 - 5*sqrt3 - 25/sqrt3 = 50 - 40*sqrt3/3   [= 26.9: outside]
// (trig results are rounded to 9 decimals, so tolerance 1e-6.) D is 100 long and t is -17.3 and -28.9: no inversion.
const BAR_SHORT60 = "{ id: bar, part: ln, with: { dx: 10 * u, w: 4 * u }, at: [-10 * u, 10 * u * sin(60)] }";
const D60 = (r: string) => `{ id: diag, part: ln, with: { dx: 10 * u * cos(60), dy: 10 * u * sin(60), w: 2 * u }, trim: [{ end: end, to: bar.right${r} }] }`;
test("trim reach: a 60 degree diagonal trimmed with `reach: line` lands at x = 50 and x = 50 - 40*sqrt(3)/3 on y = 50*sqrt(3) - 20", () => {
  const S = 50 * R3;
  const { out } = build(zp([BAR_SHORT60, D60(", reach: line")]));
  lines(contour(out, "diag"), [5 * R3, -5], [[50, S - 20], [50 - (40 * R3) / 3, S - 20], [-5 * R3, 5], [5 * R3, -5]], 1e-6);
});
test("trim reach: the same 60 degree trim with the default reach is an error", () => {
  const errs = allErrors(zp([BAR_SHORT60, D60("")]), "regular");
  assert.ok(mentions(errs, "zp", "diag","end", "regular"), errs.join("\n"));
});

// ================================================================ what reach: line does not relax
// Instances (all 3-4-5 diagonals from (0,0) to (60,80), width 20; u = (0.6,0.8), right normal (0.8,-0.6)).
const DG = "part: ln, with: { dx: 6 * u, dy: 8 * u, w: 2 * u }";
const BAR = "{ id: bar, part: ln, with: { dx: 30 * u, w: 2 * u }, at: [-10 * u, 10 * u] }";
// `par` is parallel to the diagonals, 20 wide, from (50,0) to (110,80).
const PAR = `{ id: par, ${DG}, at: [5 * u, 0] }`;
// `sv` is a short vertical bar from (300,0) to (300,20): its left rail is x = 290, and a diagonal's end rails hit it at t = (290-68)/0.6 = 370
// and (290-52)/0.6 = 396.7 (moving forward along u), far outside y in 0..20, so `segment` errors and `line` does not.
const SV = "{ id: sv, part: ln, with: { dy: 2 * u, w: 2 * u }, at: [30 * u, 0] }";
// `vb` is a tall vertical bar x = 100 (left rail x = 90), y -100..300 (the hit y is inside it). A diagonal's start rails hit x = 90 at
// t = (90-8)/0.6 = 136.7 and (90+8)/0.6 = 163.3 along u, past the stroke's other end (length 100): the trimmed start would be beyond the end.
const VB = "{ id: vb, part: ln, with: { dy: 40 * u, w: 2 * u }, at: [10 * u, -10 * u] }";
const CX = "{ id: cvx, part: cv, at: [0, 20 * u] }";
const GROUP = [
  BAR, PAR, SV, VB, CX,
  `{ id: e_par, ${DG}, at: [0, -20 * u], trim: [{ end: start, to: par.left, reach: line }] }`,
  `{ id: e_invert, ${DG}, trim: [{ end: start, to: vb.left, reach: line }] }`,
  `{ id: e_ctarget, ${DG}, trim: [{ end: end, to: cvx.left, reach: line }] }`,
  "{ id: e_cself, part: cv, at: [0, 0], trim: [{ end: end, to: bar.right, reach: line }] }",
  `{ id: e_twice, ${DG}, trim: [{ end: end, to: bar.right, reach: line }, { end: end, to: bar.left, reach: line }] }`,
  `{ id: e_nosuch, ${DG}, trim: [{ end: end, to: nosuch.right, reach: line }] }`,
  `{ id: e_self, ${DG}, trim: [{ end: end, to: e_self.right, reach: line }] }`,
  // flat targets
  "{ id: e_fpar, part: ln, with: { dx: 6 * u, w: 2 * u }, at: [0, 40 * u], trim: [{ end: end, to: { y: 50 * u } }] }",
  "{ id: e_fparx, part: ln, with: { dy: 6 * u, w: 2 * u }, at: [40 * u, 0], trim: [{ end: end, to: { x: 50 * u } }] }",
  `{ id: e_finv, ${DG}, at: [0, 30 * u], trim: [{ end: end, to: { y: -5 * u } }] }`,
  // a valid one: reach: line to a rail far outside the segment is fine
  `{ id: ok_line, ${DG}, at: [0, -40 * u], trim: [{ end: end, to: sv.left, reach: line }] }`,
];
test("trim reach errors: every broken rule is reported in one run, each naming glyph, instance, end and master; a valid `reach: line` trim reports nothing", () => {
  const errs = allErrors(zp(GROUP), "bold-condensed");
  const want: [string, string][] = [
    ["e_par", "start"], ["e_invert", "start"], ["e_ctarget", "end"], ["e_cself", "end"], ["e_twice", "end"],
    ["e_nosuch", "end"], ["e_self", "end"], ["e_fpar", "end"], ["e_fparx", "end"], ["e_finv", "end"],
  ];
  for (const [id, end] of want) assert.ok(mentions(errs, "zp", id, end, "bold-condensed"), `no error naming zp, ${id}, ${end} and the master:\n${errs.join("\n")}`);
  assert.ok(!errs.some((e) => e.includes("ok_line")), `ok_line is valid and must not error:\n${errs.join("\n")}`);
});
test("trim reach errors: with `reach: line`, a parallel target is still an error", () => {
  const errs = allErrors(zp([PAR, `{ id: e_par, ${DG}, at: [0, -20 * u], trim: [{ end: start, to: par.left, reach: line }] }`]), "regular");
  assert.ok(mentions(errs, "zp", "e_par", "start", "regular"), errs.join("\n"));
});
test("trim reach errors: with `reach: line`, a new end at or beyond the stroke's other end is still an error", () => {
  const errs = allErrors(zp([VB, `{ id: e_invert, ${DG}, trim: [{ end: start, to: vb.left, reach: line }] }`]), "regular");
  assert.ok(mentions(errs, "zp", "e_invert", "start", "regular"), errs.join("\n"));
});
test("trim reach errors: with `reach: line`, curves are still errors that say stage 2", () => {
  const a = allErrors(zp([CX, `{ id: e_ctarget, ${DG}, trim: [{ end: end, to: cvx.left, reach: line }] }`]), "regular");
  assert.ok(mentions(a, "e_ctarget", "stage 2"), a.join("\n"));
  const b = allErrors(zp([BAR, "{ id: e_cself, part: cv, at: [0, 0], trim: [{ end: end, to: bar.right, reach: line }] }"]), "regular");
  assert.ok(mentions(b, "e_cself", "stage 2"), b.join("\n"));
});
test("trim reach errors: with `reach: line`, the same end trimmed twice is still an error", () => {
  const errs = allErrors(zp([BAR, `{ id: e_twice, ${DG}, trim: [{ end: end, to: bar.right, reach: line }, { end: end, to: bar.left, reach: segment }] }`]), "regular");
  assert.ok(mentions(errs, "zp", "e_twice", "end", "regular"), errs.join("\n"));
});
test("trim reach: `reach: line` with an out-of-segment hit that moves the end FORWARD is valid (no inversion): the 3-4-5 diagonal trimmed to a far vertical bar", () => {
  // End rails reach x = 290: right P = (68,74): t = 370 -> (290, 74+296) = (290,370); left P = (52,86): t = 396.667 -> (290, 86+317.333) = (290, 403.333).
  const { out } = build(zp([SV, `{ id: diag, ${DG}, trim: [{ end: end, to: sv.left, reach: line }] }`]));
  lines(contour(out, "diag"), [8, -6], [[290, 370], [290, 86 + (238 / 0.6) * 0.8], [-8, 6], [8, -6]], 1e-6);
});

// ================================================================ flat-line targets
// -------- A 45 degree stroke D from (0,0) to (800,800), width 20 (h = 10), s = sqrt2/2; u = (s,s), right normal (s,-s).
// Right rails satisfy x - y = const: at the end knot (800,800) the right point is (800+10s, 800-10s), so x - y = 20s = 10*sqrt2;
// left points (800-10s, 800+10s) have x - y = -10*sqrt2. At the start knot: right (10s,-10s), left (-10s,10s): same constants.
// Cut the end at y = 700:  t = (700 - P.y)/u.y; right: t*s = 700 - (800-10s) = -100+10s; x = 800+10s-100+10s = 700+20s = 700+10*sqrt2.
//                          left: t*s = 700 - (800+10s) = -100-10s; x = 800-10s-100-10s = 700-20s = 700-10*sqrt2.
const D800 = (trim: string) => `{ id: diag, part: ln, with: { dx: 80 * u, dy: 80 * u, w: 2 * u }, trim: [${trim}] }`;
test("trim reach: a 45 degree stroke cut at `y: 70 * u` (y = 700) at its end gives side points (700 +- 10*sqrt2, 700)", () => {
  const { out } = build(zp([D800("{ end: end, to: { y: 70 * u } }")]));
  lines(contour(out, "diag"), [5 * R2, -5 * R2], [[700 + 10 * R2, 700], [700 - 10 * R2, 700], [-5 * R2, 5 * R2], [5 * R2, -5 * R2]]);
});
// Cut the start at y = 100: right P = (10s,-10s): t*s = 100 + 10s; x = 10s + 100 + 10s = 100+20s = 100+10*sqrt2;
//                          left  P = (-10s,10s):  t*s = 100 - 10s; x = -10s + 100 - 10s = 100-20s = 100-10*sqrt2.
// Contour: start = trimmed right point; right side to the end's right point (800+5*sqrt2, 800-5*sqrt2); cap to (800-5*sqrt2, 800+5*sqrt2);
// left side to the trimmed left point; start cap back.
test("trim reach: a flat target on the start end: the stroke cut at y = 100 at its start gives (100 +- 10*sqrt2, 100)", () => {
  const { out } = build(zp([D800("{ end: start, to: { y: 10 * u } }")]));
  lines(contour(out, "diag"), [100 + 10 * R2, 100], [[800 + 5 * R2, 800 - 5 * R2], [800 - 5 * R2, 800 + 5 * R2], [100 - 10 * R2, 100], [100 + 10 * R2, 100]]);
});
test("trim reach: a flat target on both ends of one stroke (two entries): cut at y = 100 and y = 700", () => {
  const { out } = build(zp([D800("{ end: start, to: { y: 10 * u } }, { end: end, to: { y: 70 * u } }")]));
  lines(contour(out, "diag"), [100 + 10 * R2, 100], [[700 + 10 * R2, 700], [700 - 10 * R2, 700], [100 - 10 * R2, 100], [100 + 10 * R2, 100]]);
});
// -------- x line: the 3-4-5 stroke (0,0) -> (60,80), width 20. End knot (60,80): right (68,74), left (52,86), u = (0.6,0.8).
// Cut the end at x = 44: t = (44 - P.x)/0.6.  right: t = -24/0.6 = -40, y = 74 + 0.8*(-40) = 42  -> (44,42).
//                                               left:  t = -8/0.6 = -13.333.., y = 86 - 10.6667 = 86 - 32/3 = 226/3 = 75.3333 -> (44, 226/3).
// The stroke is 100 long; the new end points are 60 and 86.7 along the rail from the start points: no inversion.
test("trim reach: a flat `x` target (a vertical line): the 3-4-5 stroke cut at x = 44 gives (44,42) and (44, 226/3)", () => {
  const { out } = build(zp([`{ id: diag, ${DG}, trim: [{ end: end, to: { x: 4.4 * u } }] }`]));
  lines(contour(out, "diag"), [8, -6], [[44, 42], [44, 226 / 3], [-8, 6], [8, -6]], 1e-6);
});
// -------- flip and `at`: the 3-4-5 stroke flipped horizontally and placed at (100,0): knots (100,0) -> (40,80), u = (-0.6,0.8), right normal (0.8,0.6).
// End knot: right (48,86), left (32,74). Start knot: right (108,6), left (92,-6). Cut the end at y = 60:
//   right: t = (60-86)/0.8 = -32.5 -> x = 48 + 19.5 = 67.5 -> (67.5,60);  left: t = (60-74)/0.8 = -17.5 -> x = 32 + 10.5 = 42.5 -> (42.5,60).
test("trim reach: a flat target with `flip` and an `at` offset is computed on the placed stroke", () => {
  const { out } = build(zp([`{ id: diag, ${DG}, at: [10 * u, 0], flip: horizontal, trim: [{ end: end, to: { y: 6 * u } }] }`]));
  // (6 * u is 60.)
  lines(contour(out, "diag"), [108, 6], [[67.5, 60], [42.5, 60], [92, -6], [108, 6]], 1e-6);
});
test("trim reach: `reach: line` with `flip` and an `at` offset: the flipped stroke trimmed to a short bar's underside", () => {
  // Bar: y = 80, from (-100,80) to (-60,80) (so the hit near x = 35..60 is outside), width 20: underside y = 70, B = (-100,70).
  // Same flipped stroke as above: end right (48,86): t = (70-86)/0.8 = -20 -> (60,70); left (32,74): t = -5 -> (35,70).
  const { out } = build(zp([
    "{ id: bar, part: ln, with: { dx: 4 * u, w: 2 * u }, at: [-10 * u, 8 * u] }",
    `{ id: diag, ${DG}, at: [10 * u, 0], flip: horizontal, trim: [{ end: end, to: bar.right, reach: line }] }`,
  ]));
  lines(contour(out, "diag"), [108, 6], [[60, 70], [35, 70], [92, -6], [108, 6]], 1e-6);
});
// -------- the expression of a flat target is evaluated per master: `y: stem`. D from (0,0) to (800,800), width 2*u, end cut at y = c = stem
// (stem differs per master, and is read from a probe stroke with width stem). The end side points: right x = c + 10*sqrt2, left x = c - 10*sqrt2
// (right rail: x - y = 10*sqrt2). The start side points are within +-7.08 of the origin, and stem is far above that (no inversion).
test("trim reach: a flat target `{ y: stem }` is evaluated in each master: the cut sits at that master's stem width", () => {
  const files = zp([
    "{ id: probe, part: ln, with: { dx: 10 * u, w: stem }, at: [0, -50 * u] }",
    D800("{ end: end, to: { y: stem } }"),
  ]);
  const widths: number[] = [];
  const shapes = MASTERS.map((m) => {
    const { sk, out } = build(files, m);
    const c = (sk.items.find((i) => i.id === "probe") as unknown as Stroke).knots[0]!.width;
    widths.push(c);
    lines(contour(out, "diag"), [5 * R2, -5 * R2], [[c + 10 * R2, c], [c - 10 * R2, c], [-5 * R2, 5 * R2], [5 * R2, -5 * R2]], 1e-9 * Math.max(1, c));
    return shapeOf(out);
  });
  for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0]);
  assert.ok(new Set(widths).size > 1, `the masters must have different stem widths, got ${widths.join(", ")}`);
});

// ================================================================ four masters, widths differ, reach: line
// H: (0,0) -> (400,0), V: (0,0) -> (0,400), both width `stem`, h = stem/2; the L corner as above with 50 replaced by h:
//   H right P = (0,-h), B = (-h,0), v = (0,1): B-P = (-h,h), cross = -h, t = -h, new (-h,-h); the left point gives (-h,h).
//   H: start (-h,-h); (400,-h); (400,h); (-h,h); back.     V: start (h,-h); (h,400); (-h,400); (-h,-h); back.
// Without overhang the hit is outside the target in EVERY master, so `segment` errors in all four.
const MASTER_USE = (r: string) => [
  `{ id: hbar, part: ln, with: { dx: 40 * u, w: stem }, trim: [{ end: start, to: vbar.left${r} }] }`,
  `{ id: vbar, part: ln, with: { dy: 40 * u, w: stem }, trim: [{ end: start, to: hbar.right${r} }] }`,
];
test("trim reach: all four masters give the same contours, point counts and segment types although the widths differ, and each master's miter corner is exact", () => {
  const files = zp(MASTER_USE(", reach: line"));
  const widths: number[] = [];
  const shapes = MASTERS.map((m) => {
    const { sk, out } = build(files, m);
    const w = (sk.items.find((i) => i.id === "hbar") as unknown as Stroke).knots[0]!.width;
    widths.push(w);
    const hh = w / 2;
    lines(contour(out, "hbar"), [-hh, -hh], [[400, -hh], [400, hh], [-hh, hh], [-hh, -hh]]);
    lines(contour(out, "vbar"), [hh, -hh], [[hh, 400], [-hh, 400], [-hh, -hh], [hh, -hh]]);
    return shapeOf(out);
  });
  for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0]);
  assert.ok(new Set(widths).size > 1, `the masters must have different widths, got ${widths.join(", ")}`);
});
test("trim reach: without `reach: line` the same corner is an error in every master, each naming that master", () => {
  const files = zp(MASTER_USE(""));
  for (const m of MASTERS) assert.ok(mentions(allErrors(files, m), "zp", "hbar", "start", m), `no error for ${m}`);
});
test("trim reach: a trimmed stroke has the same point count, segment types and order as the untrimmed one", () => {
  const plain = build(zp(MASTER_USE(", reach: line").map((u) => u.replace(/, trim: \[.*\] \}$/, " }")))).out;
  const trimmed = build(zp(MASTER_USE(", reach: line"))).out;
  const flatPlain = build(zp([D800("")])).out;
  const flat = build(zp([D800("{ end: end, to: { y: 70 * u } }")])).out;
  assert.deepEqual(shapeOf(trimmed), shapeOf(plain));
  assert.deepEqual(shapeOf(flat), shapeOf(flatPlain));
  assert.equal(trimmed.contours.length, 2);
});

// ================================================================ determinism (rule 8)
test("trim reach: the same input gives identical output, from two separate binds (reach and flat targets)", () => {
  const run = () => JSON.stringify(build(zp([...lcorner(", reach: line", ", reach: line"), D800("{ end: end, to: { y: 70 * u } }").replace("id: diag,", "id: d9,")]), "bold").out);
  assert.equal(run(), run());
});

// ================================================================ schema: the 1b keys
const SCHEMA_CASES = nonEmpty(parse(readFileSync(join(ROOT, "fixtures/trim-reach-invalid.yaml"), "utf8")) as { file: string; replace: string; by: string; message: string }[], "fixtures/trim-reach-invalid.yaml");
for (const c of SCHEMA_CASES)
  test(`fixtures/trim-reach-invalid.yaml: ${c.message} (${c.by.slice(c.by.indexOf("trim"))})`, () => {
    const files = edit(SAMPLE, c.file, c.replace, c.by);
    const l = core.load(files, SCHEMA);
    const errs = errorsOf(l.diagnostics).map((d) => core.format(d));
    assert.ok(errs.some((e) => e.includes(c.message)), `expected an error containing "${c.message}", got:\n${errs.join("\n") || "(none)"}`);
  });
test("trim reach schema: reach segment, reach line, and flat x / y targets load without errors", () => {
  for (const by of [
    "with: { run: spread }, trim: [{ end: end, to: left.right, reach: segment }] }",
    "with: { run: spread }, trim: [{ end: end, to: left.right, reach: line }] }",
    "with: { run: spread }, trim: [{ end: end, to: { y: 70 * u } }] }",
    "with: { run: spread }, trim: [{ end: start, to: { x: 10 } }] }",
    "with: { run: spread }, trim: [{ end: start, to: { x: 10 }  }, { end: end, to: left.right, reach: line }] }",
  ]) {
    const l = core.load(edit(SAMPLE, "glyphs/v.yaml", "with: { run: spread } }", by), SCHEMA);
    assert.deepEqual(errorsOf(l.diagnostics).map((d) => core.format(d)), [], by);
    assert.ok(l.project, "a project is returned");
  }
});

// ================================================================ a flat target together with reach is an error (contract item 2)
test("trim reach errors: `reach` combined with a flat target is an error (positive control: the same entry without reach is fine)", () => {
  const entry = (extra: string) => `{ id: diag, part: ln, with: { dx: 80 * u, dy: 80 * u, w: 2 * u }, trim: [{ end: end, to: { y: 70 * u }${extra} }] }`;
  assert.deepEqual(allErrors(zp([entry("")]), "regular"), [], "without reach it builds");
  for (const r of [", reach: line", ", reach: segment"]) {
    const errs = allErrors(zp([entry(r)]), "regular");
    assert.ok(errs.length >= 1, `an error for the flat target with ${r}`);
    assert.ok(errs.some((e) => e.includes("reach")), `the error must mention reach:\n${errs.join("\n")}`);
  }
});
