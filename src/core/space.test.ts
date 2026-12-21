// Independent tests for issue #48 (M3a): `space`, moving an Outline to its left sidebearing and giving it an advance.
// Contract: issue #48 body (draft 1), items 1-7; SPEC.md section 8; docs/LAWS.md P14-P18 as the issue lists them:
//   P14 extent uses the true extremes of curves, never control points
//   P15 the shift is dx = lsb - minX, applied to points, control points and anchors
//   P16 an `advance` leaves the outline and anchors where they are
//   P17 rounding happens once, half up, from unrounded values; -0 is written as 0
//   P18 structure (contours, point counts, segment types) is untouched
// Written without reading any implementation. Expected values come from hand arithmetic shown in comments, and from the
// token values in foundry/flavors (x_height 0.52 * upm = 520 in the sample Font; sides straight 0.17 * x_height = 88.4,
// round 0.085 * x_height = 44.2; in bold, straight = prev * 0.8 = 70.72 and round = prev * 0.75 = 33.15).
//
// INTERFACE THE IMPLEMENTER MUST BUILD (src/core/space.ts, exported from src/core/index.ts):
//   space(bound: Bound, outline: Outline): { spaced?: Spaced; diagnostics: Diagnostic[] }
// The glyph and the master are read from outline.glyph and outline.master (the Outline already carries them). The glyph's
// `spec.spacing`, `spec.advance` and `spec.anchors` are read from the Bound (they are not in Merged or Resolved today) and the
// master's `sides` tokens from resolve. `spaced` is absent when there is an error. Anchors are evaluated in glyph scope.
//
// Method. Hand-made outlines are spaced with test glyphs added to a copy of the sample (as place.test.ts does). The flavor `pl`
// gives the token u = 0.01 * upm = 10. The flavor `sx` is layered into the font and adds the side neg = 0 - u = -10 (bind requires every side
// a glyph uses to exist in every master, so a side missing from one master cannot reach space: see the report).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";

type Pt = readonly [number, number];
type Seg = { type: "line"; to: Pt } | { type: "curve"; c1: Pt; c2: Pt; to: Pt };
interface Contour { id: string; start: Pt; segments: Seg[] }
interface Outline { glyph: string; master: string; contours: Contour[] }
interface Spaced extends Outline { advance: number; anchors: Record<string, Pt> }
interface Span { file: string; line: number; col: number; endLine: number; endCol: number }
interface Diag { severity: "error" | "warning"; span: Span; doc: string; path: string; text: string; message: string }
type F = { path: string; text: string };
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  place(bound: unknown, glyph: string, master: string): { skeleton?: unknown; diagnostics: Diag[] };
  expand(skeleton: unknown): { outline?: Outline; diagnostics: Diag[] };
  space(bound: unknown, outline: Outline): { spaced?: Spaced; diagnostics: Diag[] };
  format(d: Diag): string;
}
const core = raw as unknown as Core;

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FONT = "first-slice";
const SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) => {
  const names = readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort();
  if (names.length === 0) throw new Error(`vacuous: directory ${d} is empty`);
  return names.map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") }));
});
const edit = (files: F[], path: string, from: string, to: string): F[] =>
  files.map((f) => (f.path === path ? (assert.ok(f.text.includes(from), `stale edit: "${from}" not in ${path}`), { ...f, text: f.text.replace(from, to) }) : f));
const errorsOf = (ds: Diag[]) => ds.filter((d) => d.severity === "error");
const show = (ds: Diag[]) => ds.map((d) => core.format(d)).join("\n");
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;

/** The sample plus test glyphs. `glyphs` maps a glyph name to the lines of its spec after `use: []`. */
function world(glyphs: Record<string, string>) {
  const names = Object.keys(glyphs);
  let files: F[] = [
    ...SAMPLE,
    { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
    { path: "flavors/sx.yaml", text: hdr("Flavor", "sx") + "  type: Tuning\n  sides:\n    neg: 0 - u\n" },
    ...names.map((n) => ({ path: `glyphs/${n}.yaml`, text: hdr("Glyph", n) + "  use: []\n" + glyphs[n]! })),
  ];
  files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, pl, sx]");
  if (names.length) files = edit(files, "fonts/first-slice.yaml", ", s, v]", `, s, v, ${names.join(", ")}]`);
  const l = core.load(files, SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  const b = core.bind(l.project, FONT);
  assert.deepEqual(errorsOf([...l.diagnostics, ...b.diagnostics]), [], `the test input must bind:\n${show(b.diagnostics)}`);
  assert.ok(b.bound, "a Bound exists");
  return { files, bound: b.bound! };
}

// ---------------------------------------------------------------- outlines and readers
const L = (x: number, y: number): Seg => ({ type: "line", to: [x, y] });
const C = (a: number, b: number, c: number, d: number, e: number, f: number): Seg => ({ type: "curve", c1: [a, b], c2: [c, d], to: [e, f] });
const outline = (glyph: string, master: string, ...contours: Contour[]): Outline => ({ glyph, master, contours });
const ct = (id: string, sx: number, sy: number, ...segments: Seg[]): Contour => ({ id, start: [sx, sy], segments });

/** Triangle (10,0) (50,0) (30,80): width 40, minX 10, maxX 50 (lines: the end points are the extent). */
const triangle = (glyph: string, master: string) => outline(glyph, master, ct("t", 10, 0, L(50, 0), L(30, 80), L(10, 0)));
/**
 * A bulge. x of the cubic is 0, 100, 100, 0, so x(t) = 300 t (1 - t), whose largest value is at t = 0.5: 300 * 0.25 = 75.
 * The control points reach x = 100 but the curve reaches only 75. The straight closing edge is at x = 0. Extent: 0 to 75.
 */
const bulge = (glyph: string, master: string) => outline(glyph, master, ct("b", 0, 0, C(100, 40, 100, 60, 0, 100), L(0, 0)));
/**
 * A curve that dips left of both end points. x of the cubic is 0, -50, 50, 100; x'(t) / 3 = -50 + 300 t - 200 t^2 (hand-derived from
 * the control differences -50, 100, 50), zero at 4t^2 - 6t + 1 = 0, t = (3 - sqrt 5) / 4 = 0.190983 (the other root is above 1).
 * With 1 - t = 0.809017: x = 3(0.654508)(0.190983)(-50) + 3(0.809017)(0.0364745)(50) + 0.0069660 * 100 = -18.7498 + 4.4263 + 0.6966
 * = -13.6269. So the extent is -13.6269 to 100 (end point), and the control point -50 is not the answer.
 */
const dip = (glyph: string, master: string) => outline(glyph, master, ct("d", 0, 0, C(-50, 0, 50, 100, 100, 100), L(0, 0)));
const DIP_MIN = -13.6269;

/** Tight x extent by solving the derivative of every cubic (the test's own oracle, written from the definition). */
function xExtent(o: { contours: Contour[] }): [number, number] {
  let lo = Infinity, hi = -Infinity;
  const take = (v: number) => { lo = Math.min(lo, v); hi = Math.max(hi, v); };
  for (const c of o.contours) {
    let p = c.start;
    take(p[0]);
    for (const s of c.segments) {
      take(s.to[0]);
      if (s.type === "curve") {
        const [a, b, cc, d] = [p[0], s.c1[0], s.c2[0], s.to[0]];
        const A = -a + 3 * b - 3 * cc + d, B = 2 * (a - 2 * b + cc), Cq = b - a; // x'(t) / 3 = A t^2 + B t + C
        const roots: number[] = [];
        if (Math.abs(A) < 1e-12) { if (Math.abs(B) > 1e-12) roots.push(-Cq / B); }
        else { const disc = B * B - 4 * A * Cq; if (disc >= 0) roots.push((-B + Math.sqrt(disc)) / (2 * A), (-B - Math.sqrt(disc)) / (2 * A)); }
        for (const t of roots) if (t > 0 && t < 1) {
          const m = 1 - t;
          take(m * m * m * a + 3 * m * m * t * b + 3 * m * t * t * cc + t * t * t * d);
        }
      }
      p = s.to;
    }
  }
  return [lo, hi];
}
const allPts = (o: { contours: Contour[] }): Pt[] =>
  o.contours.flatMap((c) => [c.start, ...c.segments.flatMap((s) => (s.type === "line" ? [s.to] : [s.c1, s.c2, s.to]))]);

function spaced(w: ReturnType<typeof world>, o: Outline): Spaced {
  const r = core.space(w.bound, o);
  assert.deepEqual(errorsOf(r.diagnostics), [], `space must succeed:\n${show(r.diagnostics)}`);
  assert.ok(r.spaced, "a Spaced is returned when there are no errors");
  return r.spaced!;
}
const deepFreeze = <T>(x: T): T => { if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.values(x).forEach(deepFreeze); Object.freeze(x); } return x; };
const isInt = (n: number) => Number.isInteger(n) && !Object.is(n, -0);

const SB = "  spacing: { left: straight, right: round }\n  anchors: { top: [u * 5, x_height] }\n";
const W = world({
  zsb: SB,                                                       // spacing glyph with an anchor
  zadv: "  advance: 0.5 * x_height\n  anchors: { top: [u * 5, x_height] }\n",   // advance 260
  zfrac: "  advance: x_height / 8 + u / 20\n  anchors: { low: [u / 20, 0 - u / 20] }\n", // advance 65.5, anchor (0.5, -0.5)
  zempty: "  advance: 0.5 * x_height\n",
  zempty_sp: "  spacing: { left: straight, right: straight }\n",
  zneg2: "  spacing: { left: neg, right: neg }\n",
  zneg: "  spacing: { left: neg, right: round }\n",
  zst: "  spacing: { left: straight, right: straight }\n",
  zro: "  spacing: { left: straight, right: round }\n",
});

// ---------------------------------------------------------------- P14: extent (contract 1)
test("P14 extent: lines use their end points, over all contours", () => {
  // Triangle minX 10, maxX 50, plus an inner contour inside it: still 10 to 50. regular: lsb 88.4, width 40, rsb round 44.2.
  const o = outline("zsb", "regular", ...triangle("zsb", "regular").contours, ct("hole", 28, 10, L(32, 10), L(30, 30), L(28, 10)));
  const s = spaced(W, o);
  assert.equal(s.advance, 173); // 88.4 + 40 + 44.2 = 172.6 -> 173
  assert.equal(xExtent(s)[0], 88); // minX = lsb 88.4 -> 88
});
test("P14 extent: a curve counts its true extreme (75), not its control points (100)", () => {
  // lsb straight 88.4, extent 0..75, rsb round 44.2: advance 88.4 + 75 + 44.2 = 207.6 -> 208. (Control points would give 232.6 -> 233.)
  assert.equal(spaced(W, bulge("zsb", "regular")).advance, 208);
});
test("P14 extent: a curve that dips left of both end points is measured at its interior extreme", () => {
  // extent -13.6269..100, width 113.6269. advance 88.4 + 113.6269 + 44.2 = 246.2269 -> 246. (Control point -50 would give 282.6 -> 283.)
  // dx = 88.4 - (-13.6269) = 102.0269: the start (0,0) lands on x = 102.03 -> 102; the end (100,100) on 202.03 -> 202.
  const s = spaced(W, dip("zsb", "regular"));
  assert.equal(s.advance, 246);
  assert.equal(s.contours[0]!.start[0], 102);
  assert.equal(s.contours[0]!.segments[0]!.to[0], 202);
  assert.ok(Math.abs(xExtent(dip("zsb", "regular"))[0] - DIP_MIN) < 1e-3, "the oracle agrees with the hand figure");
});

// ---------------------------------------------------------------- P15: shift (contract 2)
test("P15 shift: dx = lsb - minX moves points, control points and anchors (regular)", () => {
  // dx = 88.4 - 10 = 78.4. Points: 10 -> 88.4 -> 88; 50 -> 128.4 -> 128; 30 -> 108.4 -> 108. y is untouched. Anchor top (50, 520): x 128.4 -> 128.
  // advance = 88.4 + 40 + 44.2 = 172.6 -> 173.
  const s = spaced(W, triangle("zsb", "regular"));
  assert.deepEqual(s.contours[0], ct("t", 88, 0, L(128, 0), L(108, 80), L(88, 0)));
  assert.deepEqual(s.anchors, { top: [128, 520] });
  assert.equal(s.advance, 173);
});
test("P15 shift: control points move by the same dx (bulge: dx = 88.4 - 0 = 88.4)", () => {
  // start (0,0) -> 88; c1 (100,40) -> 188.4 -> 188; c2 (100,60) -> 188; end (0,100) -> 88; closing line to (0,0) -> 88.
  const s = spaced(W, bulge("zsb", "regular"));
  assert.deepEqual(s.contours[0], ct("b", 88, 0, C(188, 40, 188, 60, 88, 100), L(88, 0)));
  assert.deepEqual(s.anchors, { top: [138, 520] }); // 50 + 88.4 = 138.4 -> 138
});
test("P15 shift: the sidebearing tokens differ by master (bold: lsb 70.72, rsb 33.15)", () => {
  // dx = 70.72 - 10 = 60.72: 10 -> 70.72 -> 71; 50 -> 110.72 -> 111; 30 -> 90.72 -> 91. Anchor 50 + 60.72 = 110.72 -> 111.
  // advance = 70.72 + 40 + 33.15 = 143.87 -> 144.
  const s = spaced(W, triangle("zsb", "bold"));
  assert.deepEqual(s.contours[0], ct("t", 71, 0, L(111, 0), L(91, 80), L(71, 0)));
  assert.deepEqual(s.anchors, { top: [111, 520] });
  assert.equal(s.advance, 144);
});
test("P15 shift: an outline already at the margin still gets its advance (left and right are different tokens)", () => {
  // zst has straight both sides; the triangle in regular: 88.4 + 40 + 88.4 = 216.8 -> 217.
  assert.equal(spaced(W, triangle("zst", "regular")).advance, 217);
  // zro is straight (left) and round (right); the same outline: 88.4 + 40 + 44.2 = 172.6 -> 173. The right token is used for the right side.
  assert.equal(spaced(W, triangle("zro", "regular")).advance, 173);
});

// ---------------------------------------------------------------- P16: advance override (contract 3)
test("P16 advance override: advance is the value; outline and anchors do not move", () => {
  // advance 0.5 * 520 = 260. Triangle x stays 10, 50, 30; anchor (u * 5, x_height) = (50, 520) stays.
  const s = spaced(W, triangle("zadv", "regular"));
  assert.equal(s.advance, 260);
  assert.deepEqual(s.contours, triangle("zadv", "regular").contours);
  assert.deepEqual(s.anchors, { top: [50, 520] });
});
test("P16 advance override: also holds in bold (260 is a function of x_height, which bold does not change)", () => {
  const s = spaced(W, triangle("zadv", "bold"));
  assert.equal(s.advance, 260);
  assert.deepEqual(s.contours, triangle("zadv", "bold").contours);
});

// ---------------------------------------------------------------- P17: one rounding (contract 4)
test("P17 rounding: half up on every coordinate, control points and anchors; -0 is written as 0", () => {
  // Under an advance (no shift), coordinates are rounded as Math.floor(x + 0.5):
  // 0.5 -> 1; -0.5 -> 0 (not -0); 2.5 -> 3; -1.5 -> -1; -0.4 -> 0 (not -0); -0.6 -> -1; 1.4 -> 1; 0.4 -> 0; 2.6 -> 3
  const o = outline("zfrac", "regular", ct("r", 0.5, -0.5, L(2.5, -1.5), C(-0.4, 1.4, -0.6, 0.4, 2.6, 0), L(0.5, -0.5)));
  const s = spaced(W, o);
  const c = s.contours[0]!;
  assert.deepEqual(c.start, [1, 0]);
  assert.deepEqual(c.segments, [L(3, -1), C(0, 1, -1, 0, 3, 0), L(1, 0)]);
  // anchor low = (u / 20, 0 - u / 20) = (0.5, -0.5) -> (1, 0); advance 520 / 8 + 0.5 = 65.5 -> 66
  assert.deepEqual(s.anchors, { low: [1, 0] });
  assert.equal(s.advance, 66);
  for (const p of [...allPts(s), ...Object.values(s.anchors)]) { assert.ok(isInt(p[0]) && isInt(p[1]), `${p} is whole and not -0`); }
});
test("P17 rounding: the advance is rounded from the unrounded sum, once", () => {
  // Outline x from 10.2 to 110.6 (width 100.4). lsb straight 88.4, rsb round 44.2: sum 88.4 + 100.4 + 44.2 = 233.0 -> 233.
  // Rounding each part first gives 88 + 100 + 44 = 232. The right edge lands at 88.4 + 100.4 = 188.8 -> 189 and dx = 88.4 - 10.2 = 78.2.
  const o = outline("zsb", "regular", ct("w", 10.2, 0, L(110.6, 0), L(60, 50), L(10.2, 0)));
  const s = spaced(W, o);
  assert.equal(s.advance, 233);
  assert.equal(xExtent(s)[1], 189);
  assert.equal(xExtent(s)[0], 88);
});
test("P17 rounding: results are whole numbers, never -0, for every real glyph and master", () => {
  for (const m of ["regular", "bold", "condensed", "bold-condensed"]) for (const g of ["H", "O", "a", "e", "n", "o", "s", "v"]) {
    const s = realSpaced(g, m);
    assert.ok(isInt(s.advance), `${g} ${m} advance ${s.advance}`);
    for (const p of allPts(s)) assert.ok(isInt(p[0]) && isInt(p[1]), `${g} ${m} point ${p}`);
  }
});

// ---------------------------------------------------------------- contract 5: empty outlines
test("empty outline with advance: returned empty with that advance and no anchors", () => {
  const s = spaced(W, outline("zempty", "regular"));
  assert.deepEqual(s.contours, []);
  assert.equal(s.advance, 260);
  assert.deepEqual(s.anchors, {});
  assert.equal(s.glyph, "zempty");
  assert.equal(s.master, "regular");
});
test("empty outline without advance is an error naming the glyph, and no Spaced", () => {
  const r = core.space(W.bound, outline("zempty_sp", "regular"));
  assert.equal(r.spaced, undefined);
  const errs = errorsOf(r.diagnostics);
  assert.ok(errs.length >= 1, "an error is reported");
  assert.ok(errs.some((d) => d.message.includes("zempty_sp")), `an error names the glyph:\n${show(errs)}`);
  assert.ok(errs.every((d) => d.doc === "Glyph/zempty_sp" || d.doc.startsWith("Glyph/")), "located in the glyph document");
});
test("real .notdef and space glyphs: empty or not, they have an advance (SPEC 8: advance replaces sidebearings)", () => {
  const sp = realSpaced("space", "regular");
  assert.deepEqual(sp.contours, []);
  assert.equal(sp.advance, 260); // advance: 0.5 * x_height = 260 (foundry/glyphs/space.yaml)
});

// ---------------------------------------------------------------- contract 6: errors
// (An unknown side name cannot be tested: bind rejects a glyph whose side is missing in any master, so no Bound can reach space with one.)
test("errors: every bad sidebearing is reported, in every master (both sides negative)", () => {
  for (const m of ["regular", "bold"]) {
    const r = core.space(W.bound, triangle("zneg2", m));
    assert.equal(r.spaced, undefined, m);
    const errs = errorsOf(r.diagnostics).filter((d) => d.message.includes("neg"));
    assert.ok(errs.length >= 1, `${m}: reported\n${show(r.diagnostics)}`);
  }
});
test("errors: a negative sidebearing token is an error naming the side and its value (neg = 0 - u = -10)", () => {
  const r = core.space(W.bound, triangle("zneg", "regular"));
  assert.equal(r.spaced, undefined);
  const errs = errorsOf(r.diagnostics);
  assert.ok(errs.length >= 1, "an error is reported");
  assert.ok(errs.some((d) => d.message.includes("neg") && d.message.includes("-10")), `the message names the side and value:\n${show(errs)}`);
  assert.ok(errs.every((d) => d.doc === "Glyph/zneg" || d.doc === "Flavor/sx"), "located in the glyph or the flavor that gives the value");
});

// ---------------------------------------------------------------- P18: structure, determinism, purity (contract 7)
test("P18 structure: contour ids, count, point counts and segment types are untouched", () => {
  const o = outline("zsb", "regular",
    ...bulge("zsb", "regular").contours, ...dip("zsb", "regular").contours.map((c) => ({ ...c, id: "d2" })));
  const s = spaced(W, o);
  const shape = (x: Outline) => x.contours.map((c) => [c.id, c.segments.map((g) => g.type)]);
  assert.deepEqual(shape(s), shape(o));
  assert.equal(allPts(s).length, allPts(o).length);
  assert.equal(s.glyph, o.glyph);
  assert.equal(s.master, o.master);
});
test("P18 structure: the same shape in every master of every real glyph (F01 survives space)", () => {
  for (const g of ["H", "O", "a", "e", "n", "o", "s", "v", "space"]) {
    const ref = realSpaced(g, "regular");
    for (const m of ["bold", "condensed", "bold-condensed"]) {
      const s = realSpaced(g, m);
      assert.deepEqual(s.contours.map((c) => [c.id, c.segments.map((x) => x.type)]), ref.contours.map((c) => [c.id, c.segments.map((x) => x.type)]), `${g} ${m}`);
    }
  }
});
test("deterministic: the same input gives byte-identical output", () => {
  const a = JSON.stringify(spaced(W, dip("zsb", "bold")));
  const b = JSON.stringify(spaced(W, dip("zsb", "bold")));
  assert.equal(a, b);
});
test("the input outline is not mutated (a deeply frozen input works, and an unfrozen copy is unchanged)", () => {
  const o = deepFreeze(dip("zsb", "regular"));
  spaced(W, o); // throws if it writes to a frozen input
  const copy = dip("zsb", "regular");
  const before = JSON.stringify(copy);
  spaced(W, copy);
  assert.equal(JSON.stringify(copy), before);
});

// ---------------------------------------------------------------- real glyphs (hand-computed from tokens and known extents)
function realOutline(glyph: string, master: string): Outline {
  const p = core.place(W.bound, glyph, master);
  assert.deepEqual(errorsOf(p.diagnostics), [], show(p.diagnostics));
  const e = core.expand(p.skeleton);
  assert.deepEqual(errorsOf(e.diagnostics), [], show(e.diagnostics));
  return e.outline!;
}
function realSpaced(glyph: string, master: string): Spaced { return spaced(W, realOutline(glyph, master)); }

test("real H, regular: stems at x 0 and width 1.32 * 520 = 686.4; straight sides 88.4: advance 863", () => {
  // extent 0..686.4 (the right stem ends at width). advance 88.4 + 686.4 + 88.4 = 863.2 -> 863. Edges land at 88.4 -> 88 and 774.8 -> 775.
  const s = realSpaced("H", "regular");
  assert.equal(s.advance, 863);
  const [lo, hi] = xExtent(s);
  assert.equal(lo, 88);
  assert.equal(hi, 775);
});
test("real H, bold: width unchanged (the bold rule widens only round forms); straight 70.72 each side: advance 828", () => {
  // 70.72 + 686.4 + 70.72 = 827.84 -> 828. Edges: 70.72 -> 71 and 757.12 -> 757.
  const s = realSpaced("H", "bold");
  assert.equal(s.advance, 828);
  assert.deepEqual(xExtent(s), [71, 757]);
});
test("real O, regular: ring width 1.46 * 520 = 759.2; round sides 44.2: advance 848", () => {
  // 44.2 + 759.2 + 44.2 = 847.6 -> 848. The curve's true left and right extremes land near 44.2 and 803.4.
  const s = realSpaced("O", "regular");
  assert.equal(s.advance, 848);
  const [lo, hi] = xExtent(s);
  assert.ok(Math.abs(lo - 44.2) <= 1.5, `left extreme ${lo}`);
  assert.ok(Math.abs(hi - 803.4) <= 1.5, `right extreme ${hi}`);
});
test("real O, bold: width 759.2 * 1.1 = 835.12 (round form rule); round sides 33.15: advance 901", () => {
  // 33.15 + 835.12 + 33.15 = 901.42 -> 901.
  assert.equal(realSpaced("O", "bold").advance, 901);
});
