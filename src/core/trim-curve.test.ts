// Independent tests for issue #56, stage 2 (a curve stroke's end trimmed to a straight line): the contract is the comment headed
// "Contract for stage 2" on issue #56 (on top of stage 1, PR #65, stage 1b, PR #72, and stage 1c, PR #75); SPEC.md sections 4, 5, 6 and 9.
// Written without reading the implementation. Expected values are worked out by hand (the arithmetic is in the comments);
// none was computed by running code.
//
// Notation (as in the other trim tests). A stroke knot K has position P, direction d (degrees), width w, h = w/2, unit travel
// u = (cos d, sin d). SPEC 6: the right point of a knot is P + h * (sin d, -cos d), the left point is P - h * (sin d, -cos d).
// Stage 1/1b/1c: a trim moves a side point S along its own rail (the line through S along u) to the target line:
//     rail target B + s v:  t = cross(B - S, v) / cross(u, v),   flat target y = c: t = (c - S.y) / u.y,   x = c: t = (c - S.x) / u.x,
//     new point = S + t u,   cross(a, b) = a.x b.y - a.y b.x.
// Stage 2: for a curve stroke, u is the tangent (travel direction) of the END KNOT, and the end segment of each side is rebuilt by the
// SPEC 6 handle rule from the moved point with the SAME end tangent (the other end of that segment is untouched):
//     segment P -> Q, d = |PQ|, unit tangents tP, tQ along the direction the contour travels (so the left side, which runs back down the
//     stroke, uses the NEGATED knot directions). If P + t tP = M = Q - s tQ with t > 0 and s > 0 then c1 = P + (tension * t) tP and
//     c2 = Q - (tension * s) tQ (each handle at most d); otherwise (parallel, or M behind a point) c1 = P + (d/3) tP, c2 = Q - (d/3) tQ.
// Contour of an open stroke with n knots (SPEC 6): start at the right point of knot 0, n-1 right-side segments, the end cap (a line) to the
// left point of the last knot, n-1 left-side segments back, the start cap (a line) back to the start. Curve strokes: curve segments on the
// sides, lines for the caps.
// Units: the test flavor `pl` gives u = 10 font units (upm 1000), so "10 * u" is 100.
//
// Method: same as the other trim tests. A test glyph `zp` is added to a copy of the sample font and run through
// load -> bind -> place -> expand; the Outline is read back.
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
type Seg = { type: "line"; to: Pt } | { type: "curve"; c1: Pt; c2: Pt; to: Pt };
interface Contour { id: string; start: Pt; segments: Seg[] }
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

const PW = "    w: { type: length, default: 2 * u }\n"; // every test part has a width parameter `w`, default 20
const TEST_PARTS: F[] = [
  { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
  // A straight line stroke from (0,0) to (dx,dy), width w, square cut.
  part("ln", "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n" + PW + "  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n"),
  // The quarter-circle-like arc: K0 (0,0) dir 90 (up), K1 (600,600) dir 0 (right), tension 0.5.
  part("arcq", "  params:\n" + PW + "  curve:\n    tension: 0.5\n    knots:\n      - { name: a, at: [0, 0], dir: 90, width: w }\n      - { name: b, at: [60 * u, 60 * u], dir: 0, width: w }\n"),
  // An arc whose end tangent is oblique: K0 (0,0) dir 90, K1 (500,500) dir 45.
  part("arcd", "  params:\n" + PW + "  curve:\n    tension: 0.5\n    knots:\n      - { name: a, at: [0, 0], dir: 90, width: w }\n      - { name: b, at: [50 * u, 50 * u], dir: 45, width: w }\n"),
  // Three knots: K0 (0,0) dir 90, K1 (0,300) dir 90 (neighbour of K0, 300 away), K2 (300,600) dir 0.
  part("arc3", "  params:\n" + PW + "  curve:\n    tension: 0.5\n    knots:\n      - { name: a, at: [0, 0], dir: 90, width: w }\n      - { name: b, at: [0, 30 * u], dir: 90, width: w }\n      - { name: c, at: [30 * u, 60 * u], dir: 0, width: w }\n"),
  // A `curve` stroke lying on a straight line: (0,0) -> (800,800), both knots dir 45.
  part("cvline", "  params:\n" + PW + "  curve:\n    tension: 0.5\n    knots:\n      - { name: a, at: [0, 0], dir: 45, width: w }\n      - { name: b, at: [80 * u, 80 * u], dir: 45, width: w }\n"),
  // A ring and a shape: neither is trimmable.
  part("rg", "  ring: { width: 60 * u, height: 80 * u, side: 2 * u, cap: 2 * u }\n"),
  part("sh", "  shape: { points: [[0, 0], [10 * u, 0], [0, 10 * u]] }\n"),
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
function allErrors(files: F[], master = "regular", anyWording = false): string[] {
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
  // Stage 2 adds no key: an error that only says a key is unknown does not count as the error under test.
  assert.ok(!out.some((e) => /additional properties \((trim|reach|sides|x|y)\)/.test(e)), `the schema must accept trim, reach, sides and flat x/y targets:\n${out.join("\n")}`);
  // A curve stroke is trimmable now, so the stage 1 refusal ("curves ... are stage 2") must not be what produced the error under test.
  // (Ring, shape and curve-target tests pass anyWording: their refusal may legitimately mention a stage.)
  if (!anyWording) assert.ok(!out.some((e) => /stage 2/.test(e)), `a curve stroke must not be refused as "stage 2" any more:\n${out.join("\n")}`);
  return out;
}
const near = (got: number, want: number, what: string, tol = TOL) => assert.ok(Math.abs(got - want) <= tol, `${what}: expected ${want}, got ${got}`);
const contour = (o: Outline, id: string): Contour => {
  const c = o.contours.find((x) => x.id === id);
  assert.ok(c, `no contour "${id}" (has ${o.contours.map((x) => x.id).join(", ")})`);
  return c!;
};
const pt = (got: Pt, want: Pt, what: string, tol = TOL) => { near(got[0], want[0], `${what}.x`, tol); near(got[1], want[1], `${what}.y`, tol); };
/** Segment `i` of `c` must be a curve with the given handles and end point. */
function curveAt(c: Contour, i: number, c1: Pt, c2: Pt, to: Pt, tol = TOL): void {
  const s = c.segments[i];
  assert.ok(s, `${c.id}: no segment ${i}`);
  assert.equal(s!.type, "curve", `${c.id}[${i}] is a curve`);
  const k = s as Extract<Seg, { type: "curve" }>;
  pt(k.c1, c1, `${c.id}[${i}].c1`, tol);
  pt(k.c2, c2, `${c.id}[${i}].c2`, tol);
  pt(k.to, to, `${c.id}[${i}].to`, tol);
}
function lineAt(c: Contour, i: number, to: Pt, tol = TOL): void {
  const s = c.segments[i];
  assert.ok(s, `${c.id}: no segment ${i}`);
  assert.equal(s!.type, "line", `${c.id}[${i}] is a line`);
  pt(s!.to, to, `${c.id}[${i}].to`, tol);
}
const shapeOf = (o: Outline) => o.contours.map((c) => `${c.id}:${c.segments.map((s) => s.type).join(",")}`);
const mentions = (errs: string[], ...needles: string[]) => errs.some((e) => needles.every((n) => e.includes(n)));
const cross = (a: Pt, b: Pt) => a[0] * b[1] - a[1] * b[0];

const ARC = (trim: string, extra = "", id = "arc", part = "arcq") => `{ id: ${id}, part: ${part}${extra}${trim ? `, trim: [${trim}]` : ""} }`;

// ================================================================ the untrimmed arc (the reference for every moved case)
// arcq, w = 20, h = 10. K0 (0,0) dir 90: u = (0,1), right normal (sin d, -cos d) = (1,0): right (10,0), left (-10,0).
//                      K1 (600,600) dir 0: u = (1,0), right normal (0,-1): right (600,590), left (600,610).
// Contour: start (10,0); [0] right side curve to (600,590); [1] end cap line to (600,610); [2] left side curve to (-10,0); [3] start cap line to (10,0).
// Right side P=(10,0) tP=(0,1), Q=(600,590) tQ=(1,0): M = (10,590), t = 590, s = 590, handles 0.5*590 = 295:
//     c1 = (10,295), c2 = (600-295, 590) = (305,590).
// Left side (runs back) P=(600,610) tP=(-1,0), Q=(-10,0) tQ=(0,-1): M = (-10,610), t = 610, s = 610, handles 305:
//     c1 = (600-305, 610) = (295,610), c2 = (-10, 0+305) = (-10,305).
test("trim curve, reference: the untrimmed arc has the hand-computed handles (the rule the trimmed cases are built on)", () => {
  const { out } = build(zp([ARC("")]));
  const c = contour(out, "arc");
  pt(c.start, [10, 0], "start");
  curveAt(c, 0, [10, 295], [305, 590], [600, 590]);
  lineAt(c, 1, [600, 610]);
  curveAt(c, 2, [295, 610], [-10, 305], [-10, 0]);
  lineAt(c, 3, [10, 0]);
  assert.equal(c.segments.length, 4);
});

// ================================================================ the end, to a vertical line { x: 500 }
// End knot tangent u = (1,0): right (600,590): t = (500 - 600)/1 = -100 -> (500,590). left (600,610) -> (500,610). (Moving 100 toward the interior;
// the neighbour knot is 600*sqrt2 = 848.5 away: no inversion.)
// Right side rebuilt: P=(10,0) tP=(0,1), Q=(500,590) tQ=(1,0): M = (10,590), t = 590, s = 490: c1 = (10, 295), c2 = (500 - 245, 590) = (255,590).
// Left side rebuilt: P=(500,610) tP=(-1,0), Q=(-10,0) tQ=(0,-1): M = (-10,610), t = 510, s = 610: c1 = (500 - 255, 610) = (245,610), c2 = (-10,305).
test("trim curve: the end of a quarter arc trimmed to { x: 500 } (both sides): moved points (500,590) and (500,610), end segments rebuilt by the handle rule", () => {
  const { out } = build(zp([ARC("{ end: end, to: { x: 50 * u } }")]));
  const c = contour(out, "arc");
  pt(c.start, [10, 0], "start");
  curveAt(c, 0, [10, 295], [255, 590], [500, 590]);
  lineAt(c, 1, [500, 610]);
  curveAt(c, 2, [245, 610], [-10, 305], [-10, 0]);
  lineAt(c, 3, [10, 0]);
});
test("trim curve: `sides: left` alone moves only the left end point; the right side is exactly the untrimmed one", () => {
  const { out } = build(zp([ARC("{ end: end, to: { x: 50 * u }, sides: left }")]));
  const c = contour(out, "arc");
  curveAt(c, 0, [10, 295], [305, 590], [600, 590]);
  lineAt(c, 1, [500, 610]);
  curveAt(c, 2, [245, 610], [-10, 305], [-10, 0]);
});
test("trim curve: `sides: right` alone moves only the right end point (500,590); the left side is exactly the untrimmed one", () => {
  const { out } = build(zp([ARC("{ end: end, to: { x: 50 * u }, sides: right }")]));
  const c = contour(out, "arc");
  curveAt(c, 0, [10, 295], [255, 590], [500, 590]);
  lineAt(c, 1, [600, 610]);
  curveAt(c, 2, [295, 610], [-10, 305], [-10, 0]);
});
test("trim curve: two entries on one end, `left` and `right` to different x lines (480 and 520), move each side independently", () => {
  // right: t = 480 - 600 = -120 -> (480,590): s = 470, c2 = (480 - 235, 590) = (245,590). left: t = 520 - 600 = -80 -> (520,610):
  // left rebuilt P=(520,610): t = 530 (to M x = -10), c1 = (520 - 265, 610) = (255,610); c2 = (-10,305).
  const { out } = build(zp([ARC("{ end: end, to: { x: 48 * u }, sides: right }, { end: end, to: { x: 52 * u }, sides: left }")]));
  const c = contour(out, "arc");
  curveAt(c, 0, [10, 295], [245, 590], [480, 590]);
  lineAt(c, 1, [520, 610]);
  curveAt(c, 2, [255, 610], [-10, 305], [-10, 0]);
});
test("trim curve: extending outward is allowed: the end trimmed to { x: 700 } gives (700,590) and (700,610) and rebuilt handles", () => {
  // t = +100. Right: M = (10,590), s = 690: c2 = (700 - 345, 590) = (355,590). Left: P=(700,610): t = 710: c1 = (700 - 355, 610) = (345,610).
  const { out } = build(zp([ARC("{ end: end, to: { x: 70 * u } }")]));
  const c = contour(out, "arc");
  curveAt(c, 0, [10, 295], [355, 590], [700, 590]);
  lineAt(c, 1, [700, 610]);
  curveAt(c, 2, [345, 610], [-10, 305], [-10, 0]);
});

// ================================================================ the start, to a horizontal line { y: 100 }
// Start knot tangent u = (0,1): right (10,0): t = 100 -> (10,100); left (-10,0) -> (-10,100). Contour start becomes (10,100).
// Right rebuilt: P=(10,100) tP=(0,1), Q=(600,590) tQ=(1,0): M = (10,590), t = 490, s = 590: c1 = (10, 100 + 245) = (10,345), c2 = (305,590).
// Left rebuilt: P=(600,610) tP=(-1,0), Q=(-10,100) tQ=(0,-1): M = (-10,610), t = 610, s = 510: c1 = (295,610), c2 = (-10, 100 + 255) = (-10,355).
test("trim curve: the start of a quarter arc trimmed to { y: 100 } (both sides): moved points (10,100) and (-10,100), start segments rebuilt", () => {
  const { out } = build(zp([ARC("{ end: start, to: { y: 10 * u } }")]));
  const c = contour(out, "arc");
  pt(c.start, [10, 100], "start");
  curveAt(c, 0, [10, 345], [305, 590], [600, 590]);
  lineAt(c, 1, [600, 610]);
  curveAt(c, 2, [295, 610], [-10, 355], [-10, 100]);
  lineAt(c, 3, [10, 100]);
});
test("trim curve: on the start, `sides: right` alone moves only the right point (the contour start) to (10,100)", () => {
  const { out } = build(zp([ARC("{ end: start, to: { y: 10 * u }, sides: right }")]));
  const c = contour(out, "arc");
  pt(c.start, [10, 100], "start");
  curveAt(c, 0, [10, 345], [305, 590], [600, 590]);
  curveAt(c, 2, [295, 610], [-10, 305], [-10, 0]);
  lineAt(c, 3, [10, 100]);
});
test("trim curve: on the start, `sides: left` alone moves only the left point to (-10,100); the right side is the untrimmed one", () => {
  const { out } = build(zp([ARC("{ end: start, to: { y: 10 * u }, sides: left }")]));
  const c = contour(out, "arc");
  pt(c.start, [10, 0], "start");
  curveAt(c, 0, [10, 295], [305, 590], [600, 590]);
  curveAt(c, 2, [295, 610], [-10, 355], [-10, 100]);
  lineAt(c, 3, [10, 0]);
});
test("trim curve: both ends trimmed in one use entry (start to y = 100, end to x = 500) are independent of each other", () => {
  // Start as above; end as above. Right: P=(10,100), Q=(500,590): M=(10,590): t=490, s=490: c1=(10,345), c2=(255,590).
  // Left: P=(500,610), Q=(-10,100): M=(-10,610): t=510, s=510: c1=(245,610), c2=(-10,355).
  const { out } = build(zp([ARC("{ end: start, to: { y: 10 * u } }, { end: end, to: { x: 50 * u } }")]));
  const c = contour(out, "arc");
  pt(c.start, [10, 100], "start");
  curveAt(c, 0, [10, 345], [255, 590], [500, 590]);
  lineAt(c, 1, [500, 610]);
  curveAt(c, 2, [245, 610], [-10, 355], [-10, 100]);
  lineAt(c, 3, [10, 100]);
});

// ================================================================ a straight target stroke's rail
// Horizontal bar `hb`: (-500,110)->(500,110)?? No: from `at: [-50*u, 11*u]` = (-500,110), dx = 100*u = 1000, width 20, travels +x (v = (1,0)),
// left rail y = 110 + 10 = 120, right rail y = 110 - 10 = 100. Rail segment x -500..500.
// Start of the arc to `hb.right` (y = 100): same hits as the flat y = 100 case: P = (10,0): t = cross(B - P, v)/cross(u, v), B = (-500,100),
// B - P = (-510,100): cross((-510,100),(1,0)) = -510*0 - 100*1 = -100; cross(u,v) = cross((0,1),(1,0)) = 0*0 - 1*1 = -1: t = 100.
// -> (10,100) and (-10,100): the whole contour is the "y = 100" case.
const HB = "{ id: hb, part: ln, with: { dx: 100 * u }, at: [-50 * u, 11 * u] }";
test("trim curve: the start trimmed to a bar's right rail (y = 100) equals the flat y = 100 case", () => {
  const { out } = build(zp([HB, ARC("{ end: start, to: hb.right }")]));
  const c = contour(out, "arc");
  pt(c.start, [10, 100], "start");
  curveAt(c, 0, [10, 345], [305, 590], [600, 590]);
  curveAt(c, 2, [295, 610], [-10, 355], [-10, 100]);
  lineAt(c, 3, [10, 100]);
});
test("trim curve: the start trimmed to the bar's left rail (y = 120) gives (10,120) and (-10,120): c1 = (10, 120 + 235), c1 of the left side's c2 = (-10, 120 + 245)", () => {
  // Right rebuilt: P=(10,120), Q=(600,590): M=(10,590): t=470 -> c1 = (10, 120+235) = (10,355), c2 = (305,590).
  // Left rebuilt: P=(600,610), Q=(-10,120): M=(-10,610): s = 490 -> c2 = (-10, 120 + 245) = (-10,365), c1 = (295,610).
  const { out } = build(zp([HB, ARC("{ end: start, to: hb.left }")]));
  const c = contour(out, "arc");
  pt(c.start, [10, 120], "start");
  curveAt(c, 0, [10, 355], [305, 590], [600, 590]);
  curveAt(c, 2, [295, 610], [-10, 365], [-10, 120]);
});
// Vertical bar `vb`: (500,0)->(500,1000), width 20, v = (0,1), left of travel = (-1,0): left rail x = 490, right rail x = 510. Rail segment y 0..1000.
// End of the arc to vb.left: right point P = (600,590), u = (1,0): B = (490,0): cross(B - P, v) = cross((-110,-590),(0,1)) = -110*1 - (-590)*0 = -110;
// cross(u, v) = 1*1 - 0 = 1; t = -110 -> (490,590); left P = (600,610): same t -> (490,610). Hits y 590 and 610 lie inside 0..1000.
// Right rebuilt: M = (10,590), s = 480: c2 = (490 - 240, 590) = (250,590). Left rebuilt: P=(490,610): t to M (x=-10) = 500: c1 = (490 - 250, 610) = (240,610).
const VB = "{ id: vb, part: ln, with: { dy: 100 * u }, at: [50 * u, 0] }";
test("trim curve: the end trimmed to a vertical bar's left rail (x = 490) gives (490,590) and (490,610) with rebuilt handles", () => {
  const { out } = build(zp([VB, ARC("{ end: end, to: vb.left }")]));
  const c = contour(out, "arc");
  curveAt(c, 0, [10, 295], [250, 590], [490, 590]);
  lineAt(c, 1, [490, 610]);
  curveAt(c, 2, [240, 610], [-10, 305], [-10, 0]);
});
test("trim curve: the rail target does not depend on where it is listed (forward reference gives the same outline)", () => {
  const a = build(zp([VB, ARC("{ end: end, to: vb.left }")])).out;
  const b = build(zp([ARC("{ end: end, to: vb.left }"), VB])).out;
  assert.equal(JSON.stringify(contour(b, "arc")), JSON.stringify(contour(a, "arc")));
});

// ================================================================ reach: line
// A short bar `sb`: (300,110)->(400,110), width 20 (`at: [30*u, 11*u]`, dx = 10*u): right rail y = 100, left rail y = 120, rail segment x 300..400.
// The arc's start points hit y = 100 at x = 10 and x = -10: outside 300..400, so the default (segment) is an error and `reach: line` is the
// y = 100 case.
const SB = "{ id: sb, part: ln, with: { dx: 10 * u }, at: [30 * u, 11 * u] }";
test("trim curve: the hit outside the target's rail segment is an error by default, naming the glyph, instance, end and master", () => {
  const errs = allErrors(zp([SB, ARC("{ end: start, to: sb.right }", "", "c_range")]), "regular");
  assert.ok(mentions(errs, "zp", "c_range", "start", "regular"), errs.join("\n") || "(none)");
});
test("trim curve: with `reach: line` the same trim works and equals the y = 100 case", () => {
  const { out } = build(zp([SB, ARC("{ end: start, to: sb.right, reach: line }")]));
  const c = contour(out, "arc");
  pt(c.start, [10, 100], "start");
  curveAt(c, 0, [10, 345], [305, 590], [600, 590]);
  curveAt(c, 2, [295, 610], [-10, 355], [-10, 100]);
});
test("trim curve: `reach: line` with `sides: right` moves only the right start point", () => {
  const { out } = build(zp([SB, ARC("{ end: start, to: sb.right, reach: line, sides: right }")]));
  const c = contour(out, "arc");
  pt(c.start, [10, 100], "start");
  curveAt(c, 0, [10, 345], [305, 590], [600, 590]);
  curveAt(c, 2, [295, 610], [-10, 305], [-10, 0]);
});

// ================================================================ a three-knot curve: the neighbour knot sets the inversion limit
// arc3, w = 20. K0 (0,0) dir 90, K1 (0,300) dir 90, K2 (300,600) dir 0. Contour: start R0 (10,0); [0] R0->R1 curve; [1] R1->R2 curve; [2] cap line to L2;
// [3] L2->L1 curve; [4] L1->L0 curve; [5] start cap line. Trimming the start only changes R0, L0 and segments [0] and [4].
// The neighbour of K0 is K1, 300 away (not K2, which is further): the start may move up by less than 300.
// Start to y = 250: right (10,250), left (-10,250). Segment [0]: P=(10,250), Q=(10,300) (R1), tP = tQ = (0,1): parallel -> d/3, d = 50:
//     c1 = (10, 250 + 50/3), c2 = (10, 300 - 50/3).
// Segment [4]: P = L1 = (-10,300), Q = (-10,250), tP = tQ = (0,-1): parallel -> c1 = (-10, 300 - 50/3), c2 = (-10, 250 + 50/3).
test("trim curve: a three-knot curve's start trimmed to y = 250: only the two start segments are rebuilt (parallel tangents give d/3 handles); the rest is unchanged", () => {
  const files = [ARC("", "", "arc", "arc3")];
  const plain = contour(build(zp(files)).out, "arc");
  const { out } = build(zp([ARC("{ end: start, to: { y: 25 * u } }", "", "arc", "arc3")]));
  const c = contour(out, "arc");
  assert.equal(c.segments.length, 6);
  pt(c.start, [10, 250], "start");
  curveAt(c, 0, [10, 250 + 50 / 3], [10, 300 - 50 / 3], [10, 300]);
  assert.equal(JSON.stringify(c.segments.slice(1, 4)), JSON.stringify(plain.segments.slice(1, 4)), "segments 1..3 are unchanged");
  curveAt(c, 4, [-10, 300 - 50 / 3], [-10, 250 + 50 / 3], [-10, 250]);
  lineAt(c, 5, [10, 250]);
});
test("trim curve errors: a three-knot curve's start moved up by 301 (just past the neighbour knot 300 away) is an inversion error", () => {
  const errs = allErrors(zp([ARC("{ end: start, to: { y: 301 }, sides: both }", "", "c_inv3", "arc3")]), "regular");
  assert.ok(mentions(errs, "zp", "c_inv3", "start", "regular"), errs.join("\n") || "(none)");
});
test("trim curve errors: moved up by 350 is an error too, and the whole stroke being longer than that does not rescue it", () => {
  const errs = allErrors(zp([ARC("{ end: start, to: { y: 35 * u } }", "", "c_inv3b", "arc3")]), "regular");
  assert.ok(mentions(errs, "zp", "c_inv3b", "start", "regular"), errs.join("\n") || "(none)");
});
test("trim curve: moved up by 299 (just short of the neighbour knot) is allowed", () => {
  const { out } = build(zp([ARC("{ end: start, to: { y: 299 } }", "", "arc", "arc3")]));
  pt(contour(out, "arc").start, [10, 299], "start");
});
test("trim curve: a three-knot curve's start moved outward (to y = -50) is allowed: points (10,-50) and (-10,-50)", () => {
  const { out } = build(zp([ARC("{ end: start, to: { y: -5 * u } }", "", "arc", "arc3")]));
  const c = contour(out, "arc");
  pt(c.start, [10, -50], "start");
  pt((c.segments[4] as { to: Pt }).to, [-10, -50], "left start");
  // segment [0]: P=(10,-50), Q=(10,300), both tangents (0,1): d = 350, c1 = (10, -50 + 350/3), c2 = (10, 300 - 350/3).
  curveAt(c, 0, [10, -50 + 350 / 3], [10, 300 - 350 / 3], [10, 300]);
});

// ================================================================ inversion on the two-knot arc
// The neighbour of the end is K0, 600*sqrt2 = 848.53 away along the chord; the move is along the tangent.
test("trim curve errors: the arc's start moved up by 900 (>= 848.5) is an inversion error naming glyph, instance, start and master", () => {
  const errs = allErrors(zp([ARC("{ end: start, to: { y: 90 * u } }", "", "c_inv")]), "regular");
  assert.ok(mentions(errs, "zp", "c_inv", "start", "regular"), errs.join("\n") || "(none)");
});
test("trim curve errors: the arc's end moved back by 900 (to x = -300) is an inversion error naming the end", () => {
  const errs = allErrors(zp([ARC("{ end: end, to: { x: -30 * u } }", "", "c_inve")]), "regular");
  assert.ok(mentions(errs, "zp", "c_inve", "end", "regular"), errs.join("\n") || "(none)");
});
test("trim curve errors: an inversion on one side only (`sides: right`) is an error and names the side", () => {
  const errs = allErrors(zp([ARC("{ end: start, to: { y: 90 * u }, sides: right }", "", "c_invr")]), "regular");
  assert.ok(mentions(errs, "zp", "c_invr", "start", "right", "regular"), errs.join("\n") || "(none)");
});

// ================================================================ parallel
test("trim curve errors: the start tangent (0,1) is parallel to a flat x target { x: 100 }", () => {
  const errs = allErrors(zp([ARC("{ end: start, to: { x: 10 * u } }", "", "c_par")]), "regular");
  assert.ok(mentions(errs, "zp", "c_par", "start", "regular"), errs.join("\n") || "(none)");
});
test("trim curve errors: the end tangent (1,0) is parallel to a flat y target { y: 300 }", () => {
  const errs = allErrors(zp([ARC("{ end: end, to: { y: 30 * u } }", "", "c_pare")]), "regular");
  assert.ok(mentions(errs, "zp", "c_pare", "end", "regular"), errs.join("\n") || "(none)");
});
test("trim curve errors: the end tangent (1,0) is parallel to a horizontal bar's rail", () => {
  const errs = allErrors(zp([HB, ARC("{ end: end, to: hb.left, reach: line }", "", "c_parb")]), "regular");
  assert.ok(mentions(errs, "zp", "c_parb", "end", "regular"), errs.join("\n") || "(none)");
});

// ================================================================ double trims
test("trim curve errors: the same end trimmed twice (both, both) is an error naming the end", () => {
  const errs = allErrors(zp([ARC("{ end: end, to: { x: 50 * u } }, { end: end, to: { x: 40 * u } }", "", "c_twice")]), "regular");
  assert.ok(mentions(errs, "zp", "c_twice", "end", "regular"), errs.join("\n") || "(none)");
});
test("trim curve errors: a side trimmed twice (both with left) is an error", () => {
  const errs = allErrors(zp([ARC("{ end: end, to: { x: 50 * u } }, { end: end, to: { x: 40 * u }, sides: left }", "", "c_twices")]), "regular");
  assert.ok(mentions(errs, "zp", "c_twices", "end", "regular"), errs.join("\n") || "(none)");
});

// ================================================================ not trimmable, and a curve target
test("trim curve errors: a ring is not trimmable (an error naming glyph, instance, end and master)", () => {
  const errs = allErrors(zp(["{ id: c_ring, part: rg, trim: [{ end: end, to: { y: 10 * u } }] }"]), "regular", true);
  assert.ok(mentions(errs, "zp", "c_ring", "end", "regular"), errs.join("\n") || "(none)");
});
test("trim curve errors: a shape is not trimmable", () => {
  const errs = allErrors(zp(["{ id: c_shape, part: sh, trim: [{ end: start, to: { y: 5 * u } }] }"]), "regular", true);
  assert.ok(mentions(errs, "zp", "c_shape", "start", "regular"), errs.join("\n") || "(none)");
});
test("trim curve errors: a curve stroke as the TARGET is still an error (the message says stage 3)", () => {
  const errs = allErrors(zp(["{ id: other, part: arc3, at: [100 * u, 0] }", ARC("{ end: end, to: other.left }", "", "c_ctarget")]), "regular", true);
  assert.ok(mentions(errs, "zp", "c_ctarget", "end", "regular", "stage 3"), errs.join("\n") || "(none)");
});
test("trim curve errors: the unknown target and the stroke itself as target are still errors for a curve stroke", () => {
  const a = allErrors(zp([ARC("{ end: end, to: nope.left }", "", "c_unknown")]), "regular");
  assert.ok(mentions(a, "zp", "c_unknown", "end", "regular"), a.join("\n") || "(none)");
  const b = allErrors(zp([ARC("{ end: end, to: c_self.left }", "", "c_self")]), "regular");
  assert.ok(mentions(b, "zp", "c_self", "end", "regular"), b.join("\n") || "(none)");
});
test("trim curve errors: all problems are reported in one run", () => {
  const errs = allErrors(zp([ARC("{ end: start, to: { x: 10 * u } }", "", "c_one"), ARC("{ end: end, to: { y: 30 * u } }", "", "c_two", "arcd")]), "regular");
  assert.ok(mentions(errs, "c_one"), errs.join("\n") || "(none)");
  // arcd's end tangent is 45 degrees: not parallel to y = 300. Only c_one errs here.
  assert.ok(!mentions(errs, "c_two"), errs.join("\n"));
  const both = allErrors(zp([ARC("{ end: start, to: { x: 10 * u } }", "", "c_one"), ARC("{ end: end, to: { y: 30 * u } }", "", "c_three")]), "regular");
  assert.ok(mentions(both, "c_one") && mentions(both, "c_three"), both.join("\n") || "(none)");
});

// ================================================================ an oblique end tangent (collinearity, both handle rules)
// arcd, w = 20: K0 (0,0) dir 90, K1 (500,500) dir 45: u = (s,s), s = sqrt2/2; right normal (sin45, -cos45) = (s,-s), h*s = 10*s = 5*sqrt2.
//   end right (500 + 5*sqrt2, 500 - 5*sqrt2), end left (500 - 5*sqrt2, 500 + 5*sqrt2).
// Trim the end to x = 400: right t = (400 - 500 - 5*sqrt2)/s = -100*sqrt2 - 10: new y = 500 - 5*sqrt2 + s*t = 500 - 5*sqrt2 - 100 - 5*sqrt2 = 400 - 10*sqrt2.
//   left t = (400 - 500 + 5*sqrt2)/s = -100*sqrt2 + 10: new y = 500 + 5*sqrt2 - 100 + 5*sqrt2 = 400 + 10*sqrt2.   -> R' = (400, 400 - 10*sqrt2), L' = (400, 400 + 10*sqrt2).
// (The cap is vertical and 20*sqrt2 long: a 45 degree stroke of width 20 cut vertically.)
// Right rebuilt: P=(10,0) tP=(0,1), Q=R' tQ=(s,s): the rays meet where x = 10: Q - s' tQ with s' = 390/s gives y = 400 - 10*sqrt2 - 390 = 10 - 10*sqrt2 < 0, so
//   t < 0: M is behind P: handles d/3, d = hypot(390, 400 - 10*sqrt2): c1 = P + (d/3)(0,1), c2 = Q - (d/3)(s,s).
// Left rebuilt: P=L' tP=(-s,-s), Q=(-10,0) tQ=(0,-1): P + t tP has x = 400 - t*s = -10 at t = 410*sqrt2; y = 400 + 10*sqrt2 - 410 = 10*sqrt2 - 10 (= s' > 0): M = (-10, 10*sqrt2 - 10), both t, s > 0:
//   c1 = P + 0.5*410*sqrt2*(-s,-s) = (400 - 205, 400 + 10*sqrt2 - 205) = (195, 195 + 10*sqrt2);  c2 = Q - 0.5*s'*(0,-1) = (-10, 0 + 0.5*(10*sqrt2 - 10)) = (-10, 5*sqrt2 - 5).
test("trim curve: an arc ending at 45 degrees trimmed to { x: 400 }: exact moved points; right end segment uses the d/3 rule, left uses the tension rule", () => {
  const { out } = build(zp([ARC("{ end: end, to: { x: 40 * u } }", "", "arc", "arcd")]));
  const c = contour(out, "arc");
  const s = R2 / 2;
  const R: Pt = [400, 400 - 10 * R2], L: Pt = [400, 400 + 10 * R2];
  const d = Math.hypot(390, 400 - 10 * R2);
  pt(c.start, [10, 0], "start");
  curveAt(c, 0, [10, d / 3], [400 - (d / 3) * s, 400 - 10 * R2 - (d / 3) * s], R);
  lineAt(c, 1, L);
  curveAt(c, 2, [195, 195 + 10 * R2], [-10, 5 * R2 - 5], [-10, 0]);
  lineAt(c, 3, [10, 0]);
});
// Collinearity: a moved point is the old point plus a multiple of the end tangent, i.e. cross(new - old, u) = 0.
function endPoints(o: Outline): { r: Pt; l: Pt; sr: Pt; sl: Pt } {
  const c = contour(o, "arc");
  // two-knot stroke: curve to R1, line to L1, curve to L0, line to R0
  return { sr: c.start, r: c.segments[0]!.to, l: c.segments[1]!.to, sl: c.segments[c.segments.length - 2]!.to };
}
test("trim curve: each moved end point stays on the line through the old point along the end tangent (collinearity), oblique and axis-aligned", () => {
  for (const [part, uEnd, uStart, endTrim, startTrim] of [
    ["arcq", [1, 0] as Pt, [0, 1] as Pt, "{ x: 50 * u }", "{ y: 10 * u }"],
    ["arcd", [R2 / 2, R2 / 2] as Pt, [0, 1] as Pt, "{ x: 40 * u }", "{ y: 5 * u }"],
  ] as const) {
    const plain = endPoints(build(zp([ARC("", "", "arc", part)])).out);
    const t = endPoints(build(zp([ARC(`{ end: end, to: ${endTrim} }, { end: start, to: ${startTrim} }`, "", "arc", part)])).out);
    const d = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
    near(cross(d(t.r, plain.r), uEnd), 0, `${part} end right`);
    near(cross(d(t.l, plain.l), uEnd), 0, `${part} end left`);
    near(cross(d(t.sr, plain.sr), uStart), 0, `${part} start right`);
    near(cross(d(t.sl, plain.sl), uStart), 0, `${part} start left`);
    assert.ok(Math.abs(d(t.r, plain.r)[0]) + Math.abs(d(t.r, plain.r)[1]) > 1, `${part}: the end point really moved`);
  }
});

// ================================================================ regression: a straight stroke gives the stage 1 result
// `ln` D: (0,0) -> (800,800), width 20: u = (s,s). end right (800 + 5*sqrt2, 800 - 5*sqrt2), end left (800 - 5*sqrt2, 800 + 5*sqrt2).
// To y = 700: right x = 800 + 5*sqrt2 + (700 - 800 + 5*sqrt2) = 700 + 10*sqrt2; left x = 700 - 10*sqrt2 (as in trim-sides.test.ts).
test("trim curve, regression: a two-knot line stroke trimmed to y = 700 gives the same exact corners as stage 1", () => {
  const { out } = build(zp(["{ id: diag, part: ln, with: { dx: 80 * u, dy: 80 * u }, trim: [{ end: end, to: { y: 70 * u } }] }"]));
  const c = contour(out, "diag");
  pt(c.start, [5 * R2, -5 * R2], "start");
  assert.deepEqual(c.segments.map((x) => x.type), ["line", "line", "line", "line"]);
  lineAt(c, 0, [700 + 10 * R2, 700]);
  lineAt(c, 1, [700 - 10 * R2, 700]);
  lineAt(c, 2, [-5 * R2, 5 * R2]);
  lineAt(c, 3, [5 * R2, -5 * R2]);
});
// The same line as a `curve` stroke (cvline, both knots dir 45): the moved points are identical; the tangents are parallel so each side's
// handles are the thirds of the chord: right P = (5*sqrt2, -5*sqrt2), Q = (700 + 10*sqrt2, 700): c1 = P + (Q-P)/3, c2 = P + 2(Q-P)/3. Left runs back:
// P = (700 - 10*sqrt2, 700), Q = (-5*sqrt2, 5*sqrt2).
test("trim curve, regression: the same line as a `curve` stroke gets the same moved points and chord-thirds handles", () => {
  const { out } = build(zp([ARC("{ end: end, to: { y: 70 * u } }", "", "arc", "cvline")]));
  const c = contour(out, "arc");
  const P: Pt = [5 * R2, -5 * R2], Q: Pt = [700 + 10 * R2, 700];
  const P2: Pt = [700 - 10 * R2, 700], Q2: Pt = [-5 * R2, 5 * R2];
  const third = (a: Pt, b: Pt, k: number): Pt => [a[0] + ((b[0] - a[0]) * k) / 3, a[1] + ((b[1] - a[1]) * k) / 3];
  pt(c.start, P, "start");
  curveAt(c, 0, third(P, Q, 1), third(P, Q, 2), Q);
  lineAt(c, 1, P2);
  curveAt(c, 2, third(P2, Q2, 1), third(P2, Q2, 2), Q2);
  lineAt(c, 3, P);
});

// ================================================================ placement: `at`
// arcq placed at (100,50) (`at: [10*u, 5*u]`): everything of the { x: 500 } case (end) shifts by (100,50); the trim target { x: 60 * u } = 600 is the same line.
// start (110,50); right: c1 = (110,345), c2 = (255 + 100, 590 + 50) = (355,640), to (600,640); cap to (600,660);
// left: c1 = (245 + 100, 660) = (345,660), c2 = (90, 355), to (90,50); start cap to (110,50).
test("trim curve: with an `at` offset the trim target is in glyph coordinates (x = 600 for a shape placed at (100,50))", () => {
  const { out } = build(zp([ARC("{ end: end, to: { x: 60 * u } }", ", at: [10 * u, 5 * u]")]));
  const c = contour(out, "arc");
  pt(c.start, [110, 50], "start");
  curveAt(c, 0, [110, 345], [355, 640], [600, 640]);
  lineAt(c, 1, [600, 660]);
  curveAt(c, 2, [345, 660], [90, 355], [90, 50]);
  lineAt(c, 3, [110, 50]);
});

// ================================================================ four masters, widths differ
// arcq with `w: stem` (h = w/2), the end trimmed to x = 500: right end (500, 600 - h), left end (500, 600 + h); start right (h,0), left (-h,0).
// Right: P=(h,0), Q=(500,600-h): M = (h, 600-h): t = 600-h, s = 500-h: c1 = (h, 0.5*(600-h)), c2 = (500 - 0.5*(500-h), 600-h).
// Left: P=(500,600+h), Q=(-h,0): M = (-h, 600+h): t = 500+h, s = 600+h: c1 = (500 - 0.5*(500+h), 600+h), c2 = (-h, 0.5*(600+h)).
test("trim curve: all four masters give the same contours, segment types and counts although the widths differ, and each master's points are exact", () => {
  const files = zp([ARC("{ end: end, to: { x: 50 * u } }", ", with: { w: stem }")]);
  const widths: number[] = [];
  const shapes = MASTERS.map((m) => {
    const { sk, out } = build(files, m);
    const w = (sk.items.find((i) => i.id === "arc") as unknown as Stroke).knots[0]!.width;
    widths.push(w);
    const h = w / 2, tol = 1e-9 * Math.max(1, w);
    const c = contour(out, "arc");
    pt(c.start, [h, 0], `${m} start`, tol);
    curveAt(c, 0, [h, 0.5 * (600 - h)], [500 - 0.5 * (500 - h), 600 - h], [500, 600 - h], tol);
    lineAt(c, 1, [500, 600 + h], tol);
    curveAt(c, 2, [500 - 0.5 * (500 + h), 600 + h], [-h, 0.5 * (600 + h)], [-h, 0], tol);
    lineAt(c, 3, [h, 0], tol);
    return shapeOf(out);
  });
  for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0]);
  assert.ok(new Set(widths).size > 1, `the masters must have different widths, got ${widths.join(", ")}`);
});
test("trim curve: a trimmed curve has the same point count, segment types and order as the untrimmed one", () => {
  for (const [part, trim] of [["arcq", "{ end: end, to: { x: 50 * u } }"], ["arc3", "{ end: start, to: { y: 25 * u } }"], ["arcd", "{ end: end, to: { x: 40 * u } }"]] as const) {
    const plain = build(zp([ARC("", "", "arc", part)])).out;
    const trimmed = build(zp([ARC(trim, "", "arc", part)])).out;
    assert.deepEqual(shapeOf(trimmed), shapeOf(plain), part);
  }
});

// ================================================================ determinism (rule 8)
test("trim curve: the same input gives identical output, from two separate binds", () => {
  const run = () => JSON.stringify(build(zp([VB, ARC("{ end: end, to: vb.left, sides: right }, { end: end, to: { x: 40 * u }, sides: left }, { end: start, to: { y: 10 * u } }")]), "bold").out);
  assert.equal(run(), run());
});

// ================================================================ schema: stage 2 adds no key
const SCHEMA_CASES = nonEmpty(parse(readFileSync(join(ROOT, "fixtures/trim-curve-invalid.yaml"), "utf8")) as { file: string; replace: string; by: string; message: string }[], "fixtures/trim-curve-invalid.yaml");
for (const c of SCHEMA_CASES)
  test(`fixtures/trim-curve-invalid.yaml: ${c.message} (${c.by.slice(c.by.indexOf("trim"))})`, () => {
    const files = edit(SAMPLE, c.file, c.replace, c.by);
    const l = core.load(files, SCHEMA);
    const errs = errorsOf(l.diagnostics).map((d) => core.format(d));
    assert.ok(errs.some((e) => e.includes(c.message)), `expected an error containing "${c.message}", got:\n${errs.join("\n") || "(none)"}`);
  });
test("trim curve schema: trim on any use entry keeps loading (a part's kind is only known after bind, so the schema takes the entry for a curve part as it does for a line)", () => {
  for (const by of [
    "with: { run: spread }, trim: [{ end: end, to: left.right }] }",
    "with: { run: spread }, trim: [{ end: start, to: { x: 30 * u }, sides: left }, { end: start, to: left.right, sides: right, reach: line }] }",
  ]) {
    const l = core.load(edit(SAMPLE, "glyphs/v.yaml", "with: { run: spread } }", by), SCHEMA);
    assert.deepEqual(errorsOf(l.diagnostics).map((d) => core.format(d)), [], by);
    assert.ok(l.project, "a project is returned");
  }
});
