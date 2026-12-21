// Independent tests for issue #56, stage 1c (per-side trims: `sides: both | left | right` on a `trim` entry): the contract is the comment
// headed "Contract for stage 1c" on issue #56 (on top of stage 1, PR #65, and stage 1b, PR #72); SPEC.md sections 4, 5, 6 and 9.
// Written without reading the implementation. Expected values are worked out by hand (the arithmetic is in the comments);
// none was computed by running code.
//
// Notation (as in trim.test.ts and trim-reach.test.ts). A line stroke goes from knot K0 to knot K1 with travel direction u = (cos d, sin d),
// width w, h = w/2. SPEC 6: the right point of a knot is P + h * (sin d, -cos d), the left point is P - h * (sin d, -cos d).
// Stage 1: a trim moves a side point P along its own rail (the line through P along u) to the target rail B + s v:
//     t = cross(B - P, v) / cross(u, v),   new point = P + t u,   cross(a, b) = a.x b.y - a.y b.x.
// Stage 1b: a flat target { y: c } is the line y = c: t = (c - P.y) / u.y (and { x: c }: t = (c - P.x) / u.x); `reach: line` makes a rail infinite.
// Stage 1c: `sides: left | right` moves only that side point of the end (left/right of the STROKE's own travel direction); `both` (default)
// moves both, as before. Two entries on one end are allowed when their sides do not overlap.
// Units: the test flavor `pl` gives u = 10 font units (upm 1000), so "10 * u" is 100.
//
// Method: same as the other trim tests. A test glyph `zp` is added to a copy of the sample font and run through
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
  // A line from (0,0) to (dx,dy), width w, square cut.
  part("ln", "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n    w: { type: length, default: u }\n  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n"),
  // A curve (not allowed on either side of a trim in stages 1, 1b and 1c).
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
  // The `sides` key must be accepted: an error that only says a key is unknown does not count as the error under test.
  assert.ok(!out.some((e) => /additional properties \((trim|reach|sides|x|y)\)/.test(e)), `the schema must accept trim, reach, sides and flat x/y targets:\n${out.join("\n")}`);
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

// ================================================================ the 45 degree stroke D800
// D: (0,0) -> (800,800), width 20 (h = 10), s = sqrt2/2, h*s = 5*sqrt2. u = (s,s), right normal (s,-s).
//   start knot: right (5*sqrt2, -5*sqrt2), left (-5*sqrt2, 5*sqrt2).     end knot: right (800+5*sqrt2, 800-5*sqrt2), left (800-5*sqrt2, 800+5*sqrt2).
// A flat y = c target: new.x = P.x + (c - P.y), since u.x = u.y (t*s = c - P.y).
//   end, left  point to y = 700: x = 800-5*sqrt2 + (700 - 800 - 5*sqrt2) = 700 - 10*sqrt2.
//   end, right point to y = 700: x = 800+5*sqrt2 + (700 - 800 + 5*sqrt2) = 700 + 10*sqrt2.
// A vertical rail target: `vb` is a bar from (600,0) to (600,1000), width 20: it travels +y, so its left rail is x = 590 (right is x = 610),
// and spans y 0..1000. For a rail x = c the same arithmetic holds with the roles of x and y swapped: new.y = P.y + (c - P.x).
//   end, right point to x = 590: y = 800-5*sqrt2 + (590 - 800 - 5*sqrt2) = 590 - 10*sqrt2.   (the hit y = 576 is inside 0..1000)
//   end, left  point to x = 590: y = 800+5*sqrt2 + (590 - 800 + 5*sqrt2) = 590 + 10*sqrt2.
// Inversion: t is about -300 and -150 (moving back along u) and D is 1131 long: nothing inverts.
const D800 = (trim: string, id = "diag") => `{ id: ${id}, part: ln, with: { dx: 80 * u, dy: 80 * u, w: 2 * u }${trim ? `, trim: [${trim}]` : ""} }`;
const VB = "{ id: vb, part: ln, with: { dy: 100 * u, w: 2 * u }, at: [60 * u, 0] }";
const START_R: Pt = [5 * R2, -5 * R2];
const END_R: Pt = [800 + 5 * R2, 800 - 5 * R2];
const END_L: Pt = [800 - 5 * R2, 800 + 5 * R2];
const START_L: Pt = [-5 * R2, 5 * R2];

test("trim sides: the contract's case: end, sides left to the flat line y = 700 and sides right to the vertical rail vb.left give exact corners", () => {
  const { out } = build(zp([VB, D800("{ end: end, to: { y: 70 * u }, sides: left }, { end: end, to: vb.left, sides: right }")]));
  lines(contour(out, "diag"), START_R, [[590, 590 - 10 * R2], [700 - 10 * R2, 700], START_L, START_R]);
  lines(contour(out, "vb"), [610, 0], [[610, 1000], [590, 1000], [590, 0], [610, 0]]);
});
test("trim sides: the same two entries listed the other way round give the same contours (order independent)", () => {
  const a = build(zp([VB, D800("{ end: end, to: { y: 70 * u }, sides: left }, { end: end, to: vb.left, sides: right }")])).out;
  const b = build(zp([VB, D800("{ end: end, to: vb.left, sides: right }, { end: end, to: { y: 70 * u }, sides: left }")])).out;
  assert.equal(JSON.stringify(b), JSON.stringify(a));
});
test("trim sides: the mirror case, sides right to y = 700 and sides left to vb.left: (700 + 10*sqrt2, 700) and (590, 590 + 10*sqrt2)", () => {
  const { out } = build(zp([VB, D800("{ end: end, to: { y: 70 * u }, sides: right }, { end: end, to: vb.left, sides: left }")]));
  lines(contour(out, "diag"), START_R, [[700 + 10 * R2, 700], [590, 590 + 10 * R2], START_L, START_R]);
});
test("trim sides: a vertical rail given as a flat x target gives the same hit as the rail (sides right to { x: 590 }): (590, 590 - 10*sqrt2)", () => {
  const { out } = build(zp([D800("{ end: end, to: { x: 59 * u }, sides: right }")]));
  lines(contour(out, "diag"), START_R, [[590, 590 - 10 * R2], END_L, START_L, START_R]);
});

// ================================================================ one side only: the other stays where the end put it
test("trim sides: `sides: left` alone moves only the left point of the end; the right point stays at the end knot's right point", () => {
  const { out } = build(zp([D800("{ end: end, to: { y: 70 * u }, sides: left }")]));
  lines(contour(out, "diag"), START_R, [END_R, [700 - 10 * R2, 700], START_L, START_R]);
});
test("trim sides: `sides: right` alone moves only the right point of the end; the left point stays", () => {
  const { out } = build(zp([D800("{ end: end, to: { y: 70 * u }, sides: right }")]));
  lines(contour(out, "diag"), START_R, [[700 + 10 * R2, 700], END_L, START_L, START_R]);
});
// Start end, cut at y = 100: start right P = (5*sqrt2, -5*sqrt2): x = 5*sqrt2 + (100 + 5*sqrt2) = 100 + 10*sqrt2;
//                            start left  P = (-5*sqrt2, 5*sqrt2): x = -5*sqrt2 + (100 - 5*sqrt2) = 100 - 10*sqrt2.
// The contour starts at the start's right point and the start cap returns to it.
test("trim sides: on the start end, `sides: right` moves only the start's right point (the contour start) to (100 + 10*sqrt2, 100)", () => {
  const { out } = build(zp([D800("{ end: start, to: { y: 10 * u }, sides: right }")]));
  lines(contour(out, "diag"), [100 + 10 * R2, 100], [END_R, END_L, START_L, [100 + 10 * R2, 100]]);
});
test("trim sides: on the start end, `sides: left` moves only the start's left point to (100 - 10*sqrt2, 100)", () => {
  const { out } = build(zp([D800("{ end: start, to: { y: 10 * u }, sides: left }")]));
  lines(contour(out, "diag"), START_R, [END_R, END_L, [100 - 10 * R2, 100], START_R]);
});
test("trim sides: one side on each end (four entries' worth of moves) are independent: start right to y = 100, end left to y = 700", () => {
  const { out } = build(zp([D800("{ end: start, to: { y: 10 * u }, sides: right }, { end: end, to: { y: 70 * u }, sides: left }")]));
  lines(contour(out, "diag"), [100 + 10 * R2, 100], [END_R, [700 - 10 * R2, 700], START_L, [100 + 10 * R2, 100]]);
});

// ================================================================ `sides: both` is the default
test("trim sides: `sides: both` gives the same outline as omitting `sides`, which moves both side points (700 -+ 10*sqrt2, 700)", () => {
  const plain = build(zp([D800("{ end: end, to: { y: 70 * u } }")])).out;
  const both = build(zp([D800("{ end: end, to: { y: 70 * u }, sides: both }")])).out;
  lines(contour(plain, "diag"), START_R, [[700 + 10 * R2, 700], [700 - 10 * R2, 700], START_L, START_R]);
  assert.equal(JSON.stringify(both), JSON.stringify(plain));
});
test("trim sides: `sides: both` on a rail target equals omitting it, and equals a `left` entry plus a `right` entry to the same rail", () => {
  const files = (t: string) => zp([VB, D800(t)]);
  const plain = build(files("{ end: end, to: vb.left, reach: line }")).out;
  const both = build(files("{ end: end, to: vb.left, reach: line, sides: both }")).out;
  const split = build(files("{ end: end, to: vb.left, reach: line, sides: left }, { end: end, to: vb.left, reach: line, sides: right }")).out;
  assert.equal(JSON.stringify(both), JSON.stringify(plain));
  assert.equal(JSON.stringify(split), JSON.stringify(plain));
});

// ================================================================ two entries on one end with disjoint sides
// left to y = 700 -> (700 - 10*sqrt2, 700) (above).  right to y = 600: x = 800+5*sqrt2 + (600 - 800 + 5*sqrt2) = 600 + 10*sqrt2.
test("trim sides: two entries on one end, left to y = 700 and right to y = 600, each side lands on its own line", () => {
  const { out } = build(zp([D800("{ end: end, to: { y: 70 * u }, sides: left }, { end: end, to: { y: 60 * u }, sides: right }")]));
  lines(contour(out, "diag"), START_R, [[600 + 10 * R2, 600], [700 - 10 * R2, 700], START_L, START_R]);
});
test("trim sides: left and right entries on the start end and the end end at once (four entries) all apply", () => {
  const { out } = build(zp([D800("{ end: start, to: { y: 10 * u }, sides: left }, { end: start, to: { y: 20 * u }, sides: right }, { end: end, to: { y: 70 * u }, sides: left }, { end: end, to: { y: 60 * u }, sides: right }")]));
  // start left to y = 100: x = 100 - 10*sqrt2;  start right to y = 200: x = 5*sqrt2 + (200 + 5*sqrt2) = 200 + 10*sqrt2.
  lines(contour(out, "diag"), [200 + 10 * R2, 200], [[600 + 10 * R2, 600], [700 - 10 * R2, 700], [100 - 10 * R2, 100], [200 + 10 * R2, 200]]);
});

// ================================================================ overlap errors
// Any overlap on one end (two `both`, `both` with a side, the same side twice) is an error naming glyph, instance, end, side and master.
const OVERLAPS: [string, string, string, string][] = [
  // [label, first sides, second sides, the side the message must name]
  ["both + both", "both", "both", "both"],
  ["left + left", "left", "left", "left"],
  ["right + right", "right", "right", "right"],
  ["both + left", "both", "left", "left"],
  ["right + both", "right", "both", "right"],
  ["left + both", "left", "both", "left"],
  ["omitted + right", "", "right", "right"],
  ["omitted + omitted", "", "", "both"],
];
for (const [label, a, b, side] of OVERLAPS)
  test(`trim sides errors: overlapping entries on one end (${label}) are an error naming glyph, instance, end, side and master`, () => {
    const e = (s: string, y: number) => `{ end: end, to: { y: ${y} * u }${s ? `, sides: ${s}` : ""} }`;
    const errs = allErrors(zp([D800(`${e(a, 70)}, ${e(b, 60)}`, "dup")]), "bold-condensed");
    assert.ok(mentions(errs, "zp", "dup", "end", side, "bold-condensed"), `no error naming zp, dup, end, ${side} and the master:\n${errs.join("\n") || "(none)"}`);
  });
test("trim sides errors: disjoint sides on one end are NOT an error, and the same sides on different ends are NOT an error", () => {
  assert.deepEqual(allErrors(zp([D800("{ end: end, to: { y: 70 * u }, sides: left }, { end: end, to: { y: 60 * u }, sides: right }")])), []);
  assert.deepEqual(allErrors(zp([D800("{ end: start, to: { y: 10 * u }, sides: left }, { end: end, to: { y: 70 * u }, sides: left }")])), []);
});

// ================================================================ geometry errors per side
// Inversion on one side. S: (0,0) -> (100,100), width 20; end knot: right (100 + 5*sqrt2, 100 - 5*sqrt2) (y = 92.93), left (100 - 5*sqrt2, 100 + 5*sqrt2)
// (y = 107.07). Trim the START to y = 100 (u.y = s, so a point moves along u until its y is 100):
//   left  point: starts at y = 5*sqrt2 = 7.07, ends at y = 100, which is below the left end point (107.07): valid, x = -5*sqrt2 + (100 - 5*sqrt2) = 100 - 10*sqrt2.
//   right point: starts at y = -7.07, would reach y = 100, which is ABOVE the right end point (92.93): beyond the stroke's other end, an error.
const S100 = (trim: string, id = "diag") => `{ id: ${id}, part: ln, with: { dx: 10 * u, dy: 10 * u, w: 2 * u }, trim: [${trim}] }`;
test("trim sides: inversion is checked per moved side: the left point reaching y = 100 is valid and the stroke's other points are untouched", () => {
  const { out } = build(zp([S100("{ end: start, to: { y: 10 * u }, sides: left }")]));
  lines(contour(out, "diag"), START_R, [[100 + 5 * R2, 100 - 5 * R2], [100 - 5 * R2, 100 + 5 * R2], [100 - 10 * R2, 100], START_R]);
});
test("trim sides errors: the right point reaching y = 100 passes the end (inversion) and is an error naming glyph, instance, end, side and master", () => {
  for (const m of MASTERS) {
    const errs = allErrors(zp([S100("{ end: start, to: { y: 10 * u }, sides: right }")]), m);
    assert.ok(mentions(errs, "zp", "diag", "start", "right", m), `${m}:\n${errs.join("\n") || "(none)"}`);
  }
});
test("trim sides errors: with `sides: both` the same inversion is an error too (the right point is the one that inverts)", () => {
  const errs = allErrors(zp([S100("{ end: start, to: { y: 10 * u } }")]), "regular");
  assert.ok(mentions(errs, "zp", "diag", "start", "regular"), errs.join("\n") || "(none)");
});

// ================================================================ side-aware errors with the other stage 1 / 1b rules
const DG = "part: ln, with: { dx: 6 * u, dy: 8 * u, w: 2 * u }";
const BAR = "{ id: bar, part: ln, with: { dx: 30 * u, w: 2 * u }, at: [-10 * u, 10 * u] }";
const CX = "{ id: cvx, part: cv, at: [0, 20 * u] }";
const GROUP = [
  BAR, CX,
  // parallel: a horizontal stroke against the flat line y = 500
  "{ id: e_par, part: ln, with: { dx: 6 * u, w: 2 * u }, at: [0, 40 * u], trim: [{ end: end, to: { y: 50 * u }, sides: left }] }",
  `{ id: e_ctarget, ${DG}, trim: [{ end: end, to: cvx.left, sides: right }] }`,
  "{ id: e_cself, part: cv, at: [0, 0], trim: [{ end: end, to: bar.right, sides: left }] }",
  `{ id: e_nosuch, ${DG}, trim: [{ end: end, to: nosuch.right, sides: left }] }`,
  `{ id: e_self, ${DG}, trim: [{ end: end, to: e_self.right, sides: right }] }`,
  `{ id: e_reach, ${DG}, trim: [{ end: end, to: { y: 70 * u }, reach: line, sides: left }] }`,
  `{ id: e_dup, ${DG}, trim: [{ end: end, to: bar.right, reach: line, sides: left }, { end: end, to: bar.left, reach: line, sides: left }] }`,
  `{ id: e_inv, ${DG}, trim: [{ end: start, to: { y: 90 * u }, sides: right }] }`,
  // a valid one: left and right on one end. DG end knot (60,80): left (52,86) to y = 100 is t = 17.5 forward; right (68,74) to bar.right (y = 90) is t = 20 forward.
  `{ id: ok_two, ${DG}, trim: [{ end: end, to: { y: 10 * u }, sides: left }, { end: end, to: bar.right, reach: line, sides: right }] }`,
];
test("trim sides errors: every broken rule is reported in one run, each naming glyph, instance, end, side and master; a valid pair reports nothing", () => {
  const errs = allErrors(zp(GROUP), "bold-condensed");
  const want: [string, string, string][] = [
    ["e_par", "end", "left"], ["e_ctarget", "end", "right"], ["e_cself", "end", "left"], ["e_nosuch", "end", "left"],
    ["e_self", "end", "right"], ["e_reach", "end", "left"], ["e_dup", "end", "left"], ["e_inv", "start", "right"],
  ];
  for (const [id, end, side] of want) assert.ok(mentions(errs, "zp", id, end, side, "bold-condensed"), `no error naming zp, ${id}, ${end}, ${side} and the master:\n${errs.join("\n")}`);
  assert.ok(!errs.some((e) => e.includes("ok_two")), `ok_two is valid and must not error:\n${errs.join("\n")}`);
});
test("trim sides errors: a stroke parallel to the flat line is an error naming the side", () => {
  const errs = allErrors(zp(["{ id: e_par, part: ln, with: { dx: 6 * u, w: 2 * u }, at: [0, 40 * u], trim: [{ end: end, to: { y: 50 * u }, sides: left }] }"]), "regular");
  assert.ok(mentions(errs, "zp", "e_par", "end", "left", "regular"), errs.join("\n") || "(none)");
});
test("trim sides errors: curves with `sides` still say stage 2", () => {
  const a = allErrors(zp([CX, `{ id: e_ctarget, ${DG}, trim: [{ end: end, to: cvx.left, sides: left }] }`]), "regular");
  assert.ok(mentions(a, "e_ctarget", "stage 2"), a.join("\n"));
  const b = allErrors(zp([BAR, "{ id: e_cself, part: cv, at: [0, 0], trim: [{ end: end, to: bar.right, sides: right }] }"]), "regular");
  assert.ok(mentions(b, "e_cself", "stage 2"), b.join("\n"));
});
test("trim sides errors: `sides` together with `reach` and a flat target is still an error mentioning reach (positive control: without reach it builds)", () => {
  const entry = (extra: string) => D800(`{ end: end, to: { y: 70 * u }, sides: left${extra} }`);
  assert.deepEqual(allErrors(zp([entry("")]), "regular"), [], "without reach it builds");
  const errs = allErrors(zp([entry(", reach: line")]), "regular");
  assert.ok(errs.some((e) => e.includes("reach")), `the error must mention reach:\n${errs.join("\n") || "(none)"}`);
});

// ================================================================ `sides` with `reach: line`
// Bar: from (-100,100) to (50,100), width 40 (h = 20); bar.right (underside) is y = 80, spans x -100..50. D: (0,0) -> (100,100), width 20.
// Left end point (100 - 5*sqrt2, 100 + 5*sqrt2) to y = 80: x = 100 - 5*sqrt2 + (80 - 100 - 5*sqrt2) = 80 - 10*sqrt2 (65.86 > 50: outside the bar's rail).
// Right end point (100 + 5*sqrt2, 100 - 5*sqrt2) to y = 80: x = 100 + 5*sqrt2 + (80 - 100 + 5*sqrt2) = 80 + 10*sqrt2 (94.14: outside too).
const BAR_SHORT45 = "{ id: bar, part: ln, with: { dx: 15 * u, w: 4 * u }, at: [-10 * u, 10 * u] }";
const D45 = (r: string) => `{ id: diag, part: ln, with: { dx: 10 * u, dy: 10 * u, w: 2 * u }, trim: [{ end: end, to: bar.right${r} }] }`;
test("trim sides: `sides: left` with `reach: line` moves only the left point, onto the infinite underside: (80 - 10*sqrt2, 80)", () => {
  const { out } = build(zp([BAR_SHORT45, D45(", reach: line, sides: left")]));
  lines(contour(out, "diag"), START_R, [[100 + 5 * R2, 100 - 5 * R2], [80 - 10 * R2, 80], START_L, START_R]);
});
test("trim sides: `sides: right` with `reach: line` moves only the right point: (80 + 10*sqrt2, 80)", () => {
  const { out } = build(zp([BAR_SHORT45, D45(", reach: line, sides: right")]));
  lines(contour(out, "diag"), START_R, [[80 + 10 * R2, 80], [100 - 5 * R2, 100 + 5 * R2], START_L, START_R]);
});
test("trim sides errors: the same hit without `reach: line` is still an out-of-range error, naming the side", () => {
  const errs = allErrors(zp([BAR_SHORT45, D45(", sides: left")]), "condensed");
  assert.ok(mentions(errs, "zp", "diag", "end", "left", "condensed"), errs.join("\n") || "(none)");
});
test("trim sides: reach is per entry: a `left` entry with reach: line and a `right` entry on the same end with the default reach to a rail it does hit", () => {
  // Right end point to the vertical rail vb.left (x = 590, hit y = 576 inside 0..1000): default reach is fine.
  const { out } = build(zp([VB, D800("{ end: end, to: { y: 70 * u }, sides: left }, { end: end, to: vb.left, reach: segment, sides: right }")]));
  lines(contour(out, "diag"), START_R, [[590, 590 - 10 * R2], [700 - 10 * R2, 700], START_L, START_R]);
});

// ================================================================ flip and `at` offset
// The 3-4-5 stroke (0,0) -> (60,80), width 20, flipped horizontally and placed at (100,0): knots (100,0) -> (40,80), u = (-0.6, 0.8),
// right normal (sin d, -cos d) = (0.8, 0.6). End knot (40,80): right (48,86), left (32,74). Start knot (100,0): right (108,6), left (92,-6).
//   right end point to y = 60: t = (60 - 86)/0.8 = -32.5, x = 48 + 0.6*32.5 = 67.5 -> (67.5, 60).
//   left  end point to x = 50: t = (50 - 32)/(-0.6) = -30, y = 74 + 0.8*(-30) = 50 -> (50, 50).
// Stroke length 100; the moved points sit 67.5 and 70 along their rails from the start points: no inversion.
test("trim sides: with `flip` and an `at` offset, left and right are of the placed stroke: right to y = 60 gives (67.5,60), left to x = 50 gives (50,50)", () => {
  const { out } = build(zp([`{ id: diag, ${DG}, at: [10 * u, 0], flip: horizontal, trim: [{ end: end, to: { y: 6 * u }, sides: right }, { end: end, to: { x: 5 * u }, sides: left }] }`]));
  lines(contour(out, "diag"), [108, 6], [[67.5, 60], [50, 50], [92, -6], [108, 6]], 1e-6);
});
test("trim sides: with `flip` and `at`, `sides: right` alone leaves the placed left point at (32,74)", () => {
  const { out } = build(zp([`{ id: diag, ${DG}, at: [10 * u, 0], flip: horizontal, trim: [{ end: end, to: { y: 6 * u }, sides: right }] }`]));
  lines(contour(out, "diag"), [108, 6], [[67.5, 60], [32, 74], [92, -6], [108, 6]], 1e-6);
});
test("trim sides: with `flip` and `at`, `sides: left` alone leaves the placed right point at (48,86)", () => {
  const { out } = build(zp([`{ id: diag, ${DG}, at: [10 * u, 0], flip: horizontal, trim: [{ end: end, to: { x: 5 * u }, sides: left }] }`]));
  lines(contour(out, "diag"), [108, 6], [[48, 86], [50, 50], [92, -6], [108, 6]], 1e-6);
});

// ================================================================ four masters, widths differ
// D: (0,0) -> (800,800), width `stem` (h = stem/2, q = h*sqrt2/2 = h*s). Left end point to y = 700, right end point to y = 650:
//   left : x = 800 - q + (700 - 800 - q) = 700 - 2q = 700 - h*sqrt2.     right: x = 800 + q + (650 - 800 + q) = 650 + 2q = 650 + h*sqrt2.
// The start points are (q, -q) and (-q, q).
test("trim sides: all four masters give the same contours, point counts and segment types although the widths differ, and each master's corners are exact", () => {
  const files = zp(["{ id: diag, part: ln, with: { dx: 80 * u, dy: 80 * u, w: stem }, trim: [{ end: end, to: { y: 70 * u }, sides: left }, { end: end, to: { y: 65 * u }, sides: right }] }"]);
  const widths: number[] = [];
  const shapes = MASTERS.map((m) => {
    const { sk, out } = build(files, m);
    const w = (sk.items.find((i) => i.id === "diag") as unknown as Stroke).knots[0]!.width;
    widths.push(w);
    const h = w / 2, q = (h * R2) / 2;
    lines(contour(out, "diag"), [q, -q], [[650 + h * R2, 650], [700 - h * R2, 700], [-q, q], [q, -q]], 1e-9 * Math.max(1, w));
    return shapeOf(out);
  });
  for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0]);
  assert.ok(new Set(widths).size > 1, `the masters must have different widths, got ${widths.join(", ")}`);
});
test("trim sides: a per-side trimmed stroke has the same point count, segment types and order as the untrimmed one", () => {
  const plain = build(zp([D800("")])).out;
  const trimmed = build(zp([D800("{ end: end, to: { y: 70 * u }, sides: left }, { end: end, to: { y: 60 * u }, sides: right }")])).out;
  assert.deepEqual(shapeOf(trimmed), shapeOf(plain));
  assert.equal(trimmed.contours.length, 1);
});

// ================================================================ determinism (rule 8)
test("trim sides: the same input gives identical output, from two separate binds", () => {
  const run = () => JSON.stringify(build(zp([VB, D800("{ end: end, to: { y: 70 * u }, sides: left }, { end: end, to: vb.left, sides: right }")]), "bold").out);
  assert.equal(run(), run());
});

// ================================================================ schema: the 1c key
const SCHEMA_CASES = nonEmpty(parse(readFileSync(join(ROOT, "fixtures/trim-sides-invalid.yaml"), "utf8")) as { file: string; replace: string; by: string; message: string }[], "fixtures/trim-sides-invalid.yaml");
for (const c of SCHEMA_CASES)
  test(`fixtures/trim-sides-invalid.yaml: ${c.message} (${c.by.slice(c.by.indexOf("trim"))})`, () => {
    const files = edit(SAMPLE, c.file, c.replace, c.by);
    const l = core.load(files, SCHEMA);
    const errs = errorsOf(l.diagnostics).map((d) => core.format(d));
    assert.ok(errs.some((e) => e.includes(c.message)), `expected an error containing "${c.message}", got:\n${errs.join("\n") || "(none)"}`);
  });
test("trim sides schema: sides both, left and right (also with reach, flat targets and two entries on one end) load without errors", () => {
  for (const by of [
    "with: { run: spread }, trim: [{ end: end, to: left.right, sides: both }] }",
    "with: { run: spread }, trim: [{ end: end, to: left.right, sides: left }] }",
    "with: { run: spread }, trim: [{ end: end, to: left.right, sides: right, reach: line }] }",
    "with: { run: spread }, trim: [{ end: end, to: { y: 70 * u }, sides: left }, { end: end, to: left.right, sides: right }] }",
  ]) {
    const l = core.load(edit(SAMPLE, "glyphs/v.yaml", "with: { run: spread } }", by), SCHEMA);
    assert.deepEqual(errorsOf(l.diagnostics).map((d) => core.format(d)), [], by);
    assert.ok(l.project, "a project is returned");
  }
});
