// Independent tests for corner knots: `in` / `out` with `turn` and `scale` on a curve knot (issue #138, laws K01 to K13 of its contract).
// Written without reading the implementation. Every expected value is hand arithmetic from the contract (shown in comments) or the fixtures.
// Method for place, inspect and the error laws: test Parts and a test flavor `pl` (u = 10 font units) are added to the sample, as in
// knot-tension.test.ts, and the whole pipeline (load, bind, place, expand) is run, so a check may live in any stage the contract allows.
// Method for expand geometry: hand-built skeletons whose knots carry `in` / `out`, as in expand.test.ts. Tolerance 1e-9.
//
// Notation: h = w/2, σ = +1 left, -1 right. din = dir + in.turn, dout = dir + out.turn, τ = dout - din reduced to (-180, 180].
// Side point (K04): at + h/cos(τ/2) · unit(din + τ/2 + 90σ). Open stroke with 3 knots A, B, C (SPEC section 6):
//   seg0 A_r -> B_r, seg1 B_r -> C_r, seg2 end cap C_r -> C_l, seg3 C_l -> B_l, seg4 B_l -> A_l, seg5 start cap A_l -> A_r.
//
// Frozen misreadings (issue #138, step 0) and the tests that catch each:
//  1. turn absolute (din = in.turn):         "expand K04: 90 degree corner ..." (miter would sit at (100, ±14.14)), "expand K02 hook ..."
//                                            (din 45 gives the fallback), "inspect K13 ...", "place K06: the limit is on dout - din" (p 10).
//  2. dir instead of din/dout, or in/out swapped: "expand K02 hook ..." seg0 c2 and seg1 c1; "expand K04: 90 degree corner ..." seg0 c2
//                                            (swap gives τ = -90 and other side points); "inspect K13 ...".
//  3. left side uses knot i+1's out direction: "expand K02 hook ..." seg4 c1 (leaving B on the left must use din + 180), and
//                                            "expand K04: 90 degree corner ..." seg4 c1.
//  4. no 1/cos(τ/2) miter, or two points:    "expand K04: 90 degree corner ..." (side points and 6 segments), "expand K04: τ = -20 ...",
//                                            "expand K02/K04 closed square ...".
//  5. scale replaces tension / fallback ignores scale: "expand K03 hook: scale multiplies ...", "expand K03 fallback: ..." (several).
//  6. τ not reduced (350 seen as sharp):     "place K06: ... reduced ..." (350, -170/170, 240, 239.5).
//  7. fold against side-point distance, or one arm only: "place K07: inner side points closer than r is not a fold ...",
//                                            "place K07: next arm too short ...", "place K07: previous arm too short ...".
//  8. flip without swap on a reversed closed stroke, or swap on an open stroke: "place K10: a flip of an open stroke negates every turn
//                                            and never swaps ..." catches the swap on an open stroke. The closed half CANNOT be reached
//                                            from source today: the only closed strokes are rings, whose knots are generated and carry
//                                            no `in` / `out` (see the report on the issue).
//  9. in/out written when not given, or defaults filled: "place K12: ..." and "place K10: a flip ..." (no keys on plain knots).
// 10. port dir from din or dout:             "place K11: ..." (port dir 45, not 0 or 90; after a horizontal flip 135, not 180 or 90).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";
import { inspectGlyph } from "./inspect.ts";

// ---------------------------------------------------------------- API as the tests expect it
type Pt = readonly [number, number];
interface Span { file: string; line: number; col: number; endLine: number; endCol: number }
interface Diag { severity: "error" | "warning"; span: Span; doc: string; path: string; text: string; message: string }
interface Side { turn?: number; scale?: number }
interface Knot { name?: string; at: Pt; dir: number; width: number; tension?: number; in?: Side; out?: Side; handleIn?: Pt; handleOut?: Pt }
interface Stroke { kind: "stroke"; id: string; closed: boolean; geometry: "line" | "curve"; knots: Knot[]; tension: number; cut: "square" | "flat" }
interface Skeleton { glyph: string; master: string; items: Stroke[]; ports?: Record<string, Record<string, { at: Pt; dir?: number; width?: number }>> }
interface Contour { id: string; start: Pt; segments: any[] }
interface F { path: string; text: string }
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  bindAll(project: object): { results: { font: string; bound?: object }[]; diagnostics: Diag[] };
  place(bound: unknown, glyph: string, master: string): { skeleton?: Skeleton; diagnostics: Diag[] };
  expand(s: Skeleton): { outline?: { contours: Contour[] }; diagnostics: Diag[] };
  format(d: Diag): string;
}
const core = raw as unknown as Core;
const inspect = inspectGlyph as unknown as (b: object, glyph: string, master: string) =>
  { instances: { id: string; knots: Knot[]; pointCount: number; segmentTypes: string[][] }[]; diagnostics: Diag[] };

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FONT = "first-slice";
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];
const TOL = 1e-9;
const R2 = Math.SQRT2;
const rad = (deg: number) => (deg * Math.PI) / 180;
const SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) =>
  readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort()
    .map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") })));
assert.ok(SAMPLE.length > 0, "vacuous: no sample files");
const edit = (files: F[], path: string, from: string, to: string): F[] => {
  assert.ok(files.some((f) => f.path === path), `stale edit: no file ${path}`);
  return files.map((f) => (f.path === path ? (assert.ok(f.text.includes(from), `stale edit: "${from}" not in ${path}`), { ...f, text: f.text.replace(from, to) }) : f));
};
const errorsOf = (ds: Diag[]) => ds.filter((d) => d.severity === "error");
const show = (ds: Diag[]) => ds.map((d) => core.format(d)).join("\n");
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const part = (name: string, body: string): F => ({ path: `parts/${name}.yaml`, text: hdr("Part", name) + (body.includes("  params:") ? "" : "  params: {}\n") + body });
const close = (got: number | undefined, want: number, what: string) => assert.ok(got !== undefined && Math.abs(got - want) <= TOL, `${what}: expected ${want}, got ${got}`);
const closePt = (got: Pt | undefined, want: Pt, what: string) => { assert.ok(got, `${what}: missing`); close(got![0], want[0], `${what}.x`); close(got![1], want[1], `${what}.y`); };
const sliceOf = (files: F[], d: Diag): string => {
  const f = files.find((x) => x.path === d.span.file)!;
  const starts = [0];
  for (let i = 0; i < f.text.length; i++) if (f.text[i] === "\n") starts.push(i + 1);
  return f.text.slice(starts[d.span.line - 1]! + d.span.col - 1, starts[d.span.endLine - 1]! + d.span.endCol - 1);
};
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
/** Numbers written in a message (the message alone, not the quoted source text, which contains the inputs). */
const nums = (s: string) => (s.match(/-?\d+(?:\.\d+)?(?:e-?\d+)?/g) ?? []).map(Number);
/** Deep equality with numbers to 1e-9. */
function nearDeep(a: unknown, b: unknown, at = "value"): void {
  if (typeof a === "number" && typeof b === "number") return close(a, b, at);
  if (Array.isArray(a) && Array.isArray(b)) {
    assert.equal(a.length, b.length, `${at}: length`);
    a.forEach((x, i) => nearDeep(x, b[i], `${at}[${i}]`));
    return;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort(), `${at}: keys`);
    for (const k of Object.keys(a)) nearDeep((a as any)[k], (b as any)[k], `${at}.${k}`);
    return;
  }
  assert.deepEqual(a, b, at);
}
/** The on-curve points of a set of contours, without repeats, sorted. */
function onCurve(cs: Contour[]): Pt[] {
  const out: Pt[] = [];
  for (const c of cs) for (const p of [c.start, ...c.segments.map((s) => s.to as Pt)])
    if (!out.some((q) => Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9)) out.push(p);
  return out.sort((p, q) => (Math.abs(p[0] - q[0]) > 1e-6 ? p[0] - q[0] : p[1] - q[1]));
}
const sortPts = (ps: Pt[]) => [...ps].sort((p, q) => (Math.abs(p[0] - q[0]) > 1e-6 ? p[0] - q[0] : p[1] - q[1]));

// ---------------------------------------------------------------- test parts (u = 10)
const TEST_PARTS: F[] = [
  { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
  // Case A, a 90 degree corner: A (0,0) dir 0, B (100,0) dir 45 with in.turn -45 (din 0) and out.turn 45 (dout 90), C (100,100) dir 90. Width 20.
  part("ck", "  curve:\n    tension: 0.55\n    knots:\n"
    + "      - { name: a, at: [0, 0], dir: 0, width: 2 * u }\n"
    + "      - { name: corner, at: [10 * u, 0], dir: 45, width: 2 * u, in: { turn: -45 }, out: { turn: 45 } }\n"
    + "      - { name: c, at: [10 * u, 10 * u], dir: 90, width: 2 * u }\n"),
  // The hook: A (0,0) dir 0, B (100,100) dir 45 with in { turn 45 (din 90), scale 0.5 }, out { turn 135 (dout 180), scale 1.5 }, C (0,200) dir 90. Stroke tension 0.5.
  part("ch", "  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: a, at: [0, 0], dir: 0, width: u }\n"
    + "      - { name: b, at: [10 * u, 10 * u], dir: 45, width: u, in: { turn: 45, scale: 0.5 }, out: { turn: 135, scale: 1.5 } }\n"
    + "      - { name: c, at: [0, 20 * u], dir: 90, width: u }\n"),
  part("cht", "  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: a, at: [0, 0], dir: 0, width: u }\n"
    + "      - { name: b, at: [10 * u, 10 * u], dir: 45, width: u, tension: 0.4, in: { turn: 45, scale: 0.5 }, out: { turn: 135, scale: 1.5 } }\n"
    + "      - { name: c, at: [0, 20 * u], dir: 90, width: u }\n"),
  // K12 output: only given fields, evaluated, turn rounded to 9 decimals and not reduced.
  part("ck12", "  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: k0, at: [0, 0], dir: 0, width: u }\n"
    + "      - { name: k1, at: [10 * u, 0], dir: 0, width: u, in: { scale: 0.8 }, out: { turn: 400 } }\n"
    + "      - { name: k2, at: [20 * u, 5 * u], dir: 180, width: u, in: { turn: -170 }, out: { turn: 170 } }\n"
    + "      - { name: k3, at: [30 * u, 0], dir: 0, width: u, in: { turn: 10 / 3 } }\n"
    + "      - { name: k4, at: [40 * u, 0], dir: 0, width: u }\n"),
  // K05: a corner whose turn and width differ per master (stem: regular 87.36, bold 150.8); cm0 is the same stroke without it.
  part("cm", "  curve:\n    tension: 0.55\n    knots:\n"
    + "      - { name: a, at: [0, 0], dir: 0, width: stem }\n"
    + "      - { name: corner, at: [30 * u, 0], dir: 0, width: stem, out: { turn: 30 + stem / u, scale: 0.9 } }\n"
    + "      - { name: c, at: [60 * u, 30 * u], dir: 45, width: stem }\n"),
  part("cm0", "  curve:\n    tension: 0.55\n    knots:\n"
    + "      - { name: a, at: [0, 0], dir: 0, width: stem }\n"
    + "      - { name: corner, at: [30 * u, 0], dir: 0, width: stem }\n"
    + "      - { name: c, at: [60 * u, 30 * u], dir: 45, width: stem }\n"),
  // K09 place: scale = t - 0.5 (default t 0.6 gives 0.1).
  part("cv", "  params:\n    t: { type: ratio, default: 0.6 }\n  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: a, at: [0, 0], dir: 0, width: u }\n"
    + "      - { name: corner, at: [10 * u, 0], dir: 0, width: u, in: { scale: t - 0.5 } }\n"
    + "      - { name: c, at: [20 * u, 0], dir: 0, width: u }\n"),
  // K06 limit: corner at the origin, dir 0, din = p, dout = t. Arms 100, h = 5, so r <= 5 tan 60 = 8.66 never folds.
  part("cl", "  params:\n    p: { type: ratio, default: 0 }\n    t: { type: ratio, default: 0 }\n  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: a, at: [0 - 10 * u, 0], dir: 0, width: u }\n"
    + "      - { name: corner, at: [0, 0], dir: 0, width: u, in: { turn: p }, out: { turn: t } }\n"
    + "      - { name: c, at: [10 * u, 0], dir: 0, width: u }\n"),
  // K07 fold: a 90 degree left corner (din 0, dout 90) at the origin; previous arm arm1 (A at (-arm1, 0)), next arm arm2 (C at (0, arm2)).
  part("cf", "  params:\n    w: { type: length, default: u }\n    arm1: { type: length, default: 10 * u }\n    arm2: { type: length, default: 10 * u }\n"
    + "  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: a, at: [0 - arm1, 0], dir: 0, width: w }\n"
    + "      - { name: corner, at: [0, 0], dir: 45, width: w, in: { turn: -45 }, out: { turn: 45 } }\n"
    + "      - { name: c, at: [0, arm2], dir: 90, width: w }\n"),
  part("ln", "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n    w: { type: length, default: u }\n  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n"),
];
function zk(use: string[], extra: F[] = []): F[] {
  const text = hdr("Glyph", "zk") + "  use:\n" + use.map((u) => `    - ${u}\n`).join("") + "  spacing: { left: straight, right: straight }\n";
  let files: F[] = [...SAMPLE, ...TEST_PARTS, ...extra, { path: "glyphs/zk.yaml", text }];
  files = edit(files, "fonts/first-slice.yaml", ", s, v]", ", s, v, zk]");
  files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, pl]");
  return files;
}
function bound(files: F[]) {
  const l = core.load(files, SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  const b = core.bind(l.project, FONT);
  assert.deepEqual(errorsOf([...l.diagnostics, ...b.diagnostics]).map((d) => core.format(d)), [], "the test input must load and bind");
  return b.bound!;
}
function placedSk(use: string[], master = "regular", extra: F[] = []): Skeleton {
  const out = core.place(bound(zk(use, extra)), "zk", master);
  assert.deepEqual(errorsOf(out.diagnostics).map((d) => core.format(d)), [], "place must succeed");
  assert.ok(out.skeleton, "a skeleton is expected");
  return out.skeleton!;
}
const placed = (use: string[], master = "regular", extra: F[] = []) => placedSk(use, master, extra).items;
/** Place and expand with no error; the contours. */
function built(use: string[], master = "regular", extra: F[] = []): Contour[] {
  const sk = placedSk(use, master, extra);
  const r = core.expand(sk);
  assert.deepEqual(errorsOf(r.diagnostics).map((d) => core.format(d)), [], "expand must succeed");
  assert.ok(r.outline, "an outline is expected");
  return r.outline!.contours;
}
/** Every error from load, bind, place and expand of glyph zk (a law's check may live in any of them). */
function pipelineErrors(files: F[], master = "regular"): Diag[] {
  const l = core.load(files, SCHEMA);
  const errs = errorsOf(l.diagnostics);
  if (!l.project) return errs;
  const b = core.bind(l.project, FONT);
  errs.push(...errorsOf(b.diagnostics));
  if (!b.bound) return errs;
  const p = core.place(b.bound, "zk", master);
  errs.push(...errorsOf(p.diagnostics));
  if (p.skeleton) errs.push(...errorsOf(core.expand(p.skeleton).diagnostics));
  return errs;
}
const knotOf = (s: Stroke, name: string) => { const k = s.knots.find((x) => x.name === name); assert.ok(k, `knot ${name} missing`); return k!; };

// ================================================================ (1) schema and fixtures (K09 load and bind)
const VALID = parse(readFileSync(join(ROOT, "fixtures/knot-corner-valid.yaml"), "utf8")) as { file: string; replace: string; by: string }[];
const INVALID = parse(readFileSync(join(ROOT, "fixtures/knot-corner-invalid.yaml"), "utf8")) as { stage: "load" | "bind"; file: string; replace: string; by: string; message: string }[];
assert.ok(VALID.length > 0 && INVALID.length > 0, "vacuous: fixtures empty");
for (const c of VALID)
  test(`fixtures/knot-corner-valid.yaml: ${c.by.slice(-70)} loads and binds with no error`, () => {
    const l = core.load(edit(SAMPLE, c.file, c.replace, c.by), SCHEMA);
    assert.deepEqual(errorsOf(l.diagnostics).map((d) => core.format(d)), []);
    assert.ok(l.project);
    const all = core.bindAll(l.project!);
    assert.deepEqual(errorsOf(all.diagnostics).map((d) => core.format(d)), []);
  });
for (const c of INVALID)
  test(`fixtures/knot-corner-invalid.yaml (${c.stage}): ${c.by.slice(-50)} fails mentioning ${c.message}`, () => {
    const l = core.load(edit(SAMPLE, c.file, c.replace, c.by), SCHEMA);
    let errs = errorsOf(l.diagnostics);
    if (c.stage === "bind") {
      assert.deepEqual(errs.map((d) => core.format(d)), [], "a bare negative scale literal is a bind error, not a schema error");
      errs = errorsOf(core.bindAll(l.project!).diagnostics);
    }
    assert.ok(errs.length > 0, "an error is expected");
    assert.ok(errs.some((d) => (core.format(d) + d.path).includes(c.message)), `expected an error mentioning ${c.message}, got:\n${show(errs)}`);
  });

// ================================================================ (2) K09 bind and place
test("bind K09: a bare negative scale literal on a Part knot is an error naming the knot, on the literal", () => {
  const cb = part("cb", "  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: a, at: [0, 0], dir: 0, width: u }\n"
    + "      - { name: mid, at: [10 * u, 0], dir: 0, width: u, in: { turn: 10, scale: -0.5 } }\n"
    + "      - { name: c, at: [20 * u, 0], dir: 0, width: u }\n");
  const files = zk(["{ id: t, part: ck }"], [cb]);
  const l = core.load(files, SCHEMA);
  assert.deepEqual(errorsOf(l.diagnostics).map((d) => core.format(d)), [], "not a schema error");
  const errs = errorsOf(core.bind(l.project!, FONT).diagnostics);
  assert.ok(errs.some((d) => sliceOf(files, d).includes("-0.5") && (d.message + d.path).includes("mid")), show(errs));
});

test("bind K09: a glyph-level knots param with a negative scale literal is an error naming that knot; 0 and positive bind", () => {
  const knots = (s: string) => `{ id: s, part: spline, with: { knots: [{ name: ka, at: [0, 0], dir: 0, width: u }, { name: kb, at: [10 * u, 0], dir: 0, width: u, out: { scale: ${s} } }, { name: kc, at: [20 * u, 0], dir: 0, width: u }] } }`;
  const files = zk([knots("-0.2")]);
  const l = core.load(files, SCHEMA);
  assert.deepEqual(errorsOf(l.diagnostics).map((d) => core.format(d)), [], "not a schema error");
  const errs = errorsOf(core.bind(l.project!, FONT).diagnostics);
  assert.ok(errs.some((d) => (d.message + d.path).includes("kb") && sliceOf(files, d).includes("-0.2")), show(errs));
  for (const ok of ["0", "0.3"]) bound(zk([knots(ok)]));
});

test("bind K09: a bare negative turn literal is fine (turn may be any real number)", () => {
  bound(zk(["{ id: s, part: spline, with: { knots: [{ at: [0, 0], dir: 0, width: u }, { name: kb, at: [10 * u, 0], dir: 0, width: u, in: { turn: -30 }, out: { turn: -400 } }, { at: [20 * u, 0], dir: 0, width: u }] } }"]));
});

test("bind: turn and scale are typed as ratios: a length there is a bind error mentioning the field", () => {
  for (const [side, field] of [["out: { turn: u }", "turn"], ["in: { scale: u }", "scale"]] as const) {
    const bad = part("cty", "  curve:\n    tension: 0.5\n    knots:\n"
      + "      - { name: a, at: [0, 0], dir: 0, width: u }\n"
      + `      - { name: mid, at: [10 * u, 0], dir: 0, width: u, ${side} }\n`
      + "      - { name: c, at: [20 * u, 0], dir: 0, width: u }\n");
    const files = zk(["{ id: t, part: ck }"], [bad]);
    const l = core.load(files, SCHEMA);
    assert.deepEqual(errorsOf(l.diagnostics).map((d) => core.format(d)), [], `${field}: not a schema error`);
    const errs = errorsOf(core.bind(l.project!, FONT).diagnostics);
    assert.ok(errs.some((d) => (core.format(d) + d.path).includes(field)), `${field}:\n${show(errs)}`);
  }
});

test("place K09: a negative evaluated scale is a place error (t = 0.2 gives 0.2 - 0.5 = -0.3); t = 0.6 gives 0.1", () => {
  const out = core.place(bound(zk(["{ id: t, part: cv, with: { t: 0.2 } }"])), "zk", "regular");
  const errs = errorsOf(out.diagnostics);
  assert.ok(errs.length >= 1, "an error is expected");
  assert.ok(errs.some((d) => /scale/.test(core.format(d) + d.path)), show(errs));
  const [s] = placed(["{ id: t, part: cv }"]);
  close(knotOf(s!, "corner").in?.scale, 0.1, "scale 0.6 - 0.5");
});

// ================================================================ (3) K08 end knots
test("K08: `out` on the first knot of an open stroke is an error naming the knot", () => {
  const p = part("ce", "  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: startknot, at: [0, 0], dir: 0, width: u, out: { turn: 10 } }\n"
    + "      - { name: mid, at: [10 * u, 0], dir: 0, width: u }\n"
    + "      - { name: endknot, at: [20 * u, 0], dir: 0, width: u }\n");
  const errs = pipelineErrors(zk(["{ id: t, part: ce }"], [p]));
  assert.ok(errs.some((d) => (d.message + d.path).includes("startknot")), show(errs));
});

test("K08: `in` on the first knot (scale only) is an error naming the knot", () => {
  const p = part("ce", "  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: startknot, at: [0, 0], dir: 0, width: u, in: { scale: 0.5 } }\n"
    + "      - { name: endknot, at: [20 * u, 0], dir: 0, width: u }\n");
  const errs = pipelineErrors(zk(["{ id: t, part: ce }"], [p]));
  assert.ok(errs.some((d) => (d.message + d.path).includes("startknot")), show(errs));
});

test("K08: `in` on the last knot of an open stroke is an error naming the knot", () => {
  const p = part("ce", "  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: startknot, at: [0, 0], dir: 0, width: u }\n"
    + "      - { name: mid, at: [10 * u, 0], dir: 0, width: u }\n"
    + "      - { name: endknot, at: [20 * u, 0], dir: 0, width: u, in: { turn: 10 } }\n");
  const errs = pipelineErrors(zk(["{ id: t, part: ce }"], [p]));
  assert.ok(errs.some((d) => (d.message + d.path).includes("endknot")), show(errs));
});

test("K08: a glyph-level knots param with `out` on its last knot is an error naming the knot", () => {
  const errs = pipelineErrors(zk(["{ id: s, part: spline, with: { knots: [{ name: ka, at: [0, 0], dir: 0, width: u }, { name: kz, at: [10 * u, 0], dir: 0, width: u, out: { turn: 5 } }] } }"]));
  assert.ok(errs.some((d) => (d.message + d.path).includes("kz")), show(errs));
});

test("K08: an interior corner knot is not an error (the same stroke with the corner on the middle knot)", () => {
  assert.deepEqual(pipelineErrors(zk(["{ id: t, part: ck }"])).map((d) => core.format(d)), []);
});

// ================================================================ (4) K06 corner limit, with τ reduced (K01)
const limitErrs = (w: string) => pipelineErrors(zk([`{ id: t, part: cl, with: { ${w} } }`]));
const isLimit = (d: Diag, tau: number) => (d.message + d.path).includes("corner") && d.doc === "Glyph/zk"
  && nums(d.message).some((n) => Math.abs(Math.abs(n) - Math.abs(tau)) < 1e-6) && nums(d.message).some((n) => n === 120);

test("place K06: |τ| = 120 is allowed (out.turn 120; out.turn -120)", () => {
  for (const w of ["t: 120", "t: 0 - 120"]) assert.deepEqual(limitErrs(w).map((d) => core.format(d)), [], w);
});

test("place K06: |τ| = 120.5 is an error naming the source, the knot, τ and the limit 120", () => {
  for (const w of ["t: 120.5", "t: 0 - 120.5"]) {
    const errs = limitErrs(w);
    assert.ok(errs.some((d) => isLimit(d, 120.5)), `${w}:\n${show(errs)}`);
  }
});

test("place K06: the limit is on dout - din, not on out.turn: p 10, t 130 is τ = 120 (ok); p 10, t 130.5 is τ = 120.5 (error)", () => {
  assert.deepEqual(limitErrs("p: 10, t: 130").map((d) => core.format(d)), []);
  const errs = limitErrs("p: 10, t: 130.5");
  assert.ok(errs.some((d) => isLimit(d, 120.5)), show(errs));
});

test("place K06: τ is reduced to (-180, 180] before the limit: 350 is -10, -170/170 is 340 = -20, 240 is -120 (all ok); 239.5 is -120.5 (error)", () => {
  for (const w of ["t: 350", "p: 0 - 170, t: 170", "t: 240", "p: 0 - 400, t: 0 - 400"])
    assert.deepEqual(limitErrs(w).map((d) => core.format(d)), [], w);
  const errs = limitErrs("t: 239.5");
  assert.ok(errs.some((d) => isLimit(d, 120.5)), show(errs));
});

// ================================================================ (5) K07 fold
// cf: din 0, dout 90, τ = 90, r = h tan 45 = h. Centreline arms arm1 (previous) and arm2 (next).
const foldErrs = (w: string) => pipelineErrors(zk([`{ id: t, part: cf, with: { ${w} } }`]));
const isFold = (d: Diag, r: number, arm: number) => (d.message + d.path).includes("corner") && d.doc === "Glyph/zk"
  && nums(d.message).some((n) => Math.abs(n - r) < 1e-3) && nums(d.message).some((n) => Math.abs(n - arm) < 1e-3);

test("place K07: inner side points closer than r is not a fold; only the centreline arms count (w 40: r = 20 < arm 30)", () => {
  // Inner (left) side points: corner (-20, 20), C (-20, 30): 10 apart, less than r = 20. The centreline arm is 30 > 20: no error.
  assert.deepEqual(foldErrs("w: 4 * u, arm1: 10 * u, arm2: 3 * u").map((d) => core.format(d)), []);
  assert.deepEqual(foldErrs("w: 4 * u, arm1: 3 * u, arm2: 10 * u").map((d) => core.format(d)), []);
});

test("place K07: next arm too short: w 80 gives r = 40 >= arm2 30 (arm1 100): an error naming the knot, r and the arm", () => {
  const errs = foldErrs("w: 8 * u, arm1: 10 * u, arm2: 3 * u");
  assert.ok(errs.some((d) => isFold(d, 40, 30)), show(errs));
});

test("place K07: previous arm too short: w 80 gives r = 40 >= arm1 30 (arm2 100): an error naming the knot, r and the arm", () => {
  const errs = foldErrs("w: 8 * u, arm1: 3 * u, arm2: 10 * u");
  assert.ok(errs.some((d) => isFold(d, 40, 30)), show(errs));
});

test("place K07: a knot with τ = 0 (no corner) never folds, however wide (w 80, arm 30, in and out turn 0)", () => {
  // the same stroke shape as cf but with dir 0 on the middle knot and no turn: τ = 0, so r = 0.
  const p = part("cz", "  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: a, at: [0 - 3 * u, 0], dir: 0, width: 8 * u }\n"
    + "      - { name: corner, at: [0, 0], dir: 0, width: 8 * u, in: { turn: 0 }, out: { turn: 0 } }\n"
    + "      - { name: c, at: [3 * u, 0], dir: 0, width: 8 * u }\n");
  assert.deepEqual(pipelineErrors(zk(["{ id: t, part: cz }"], [p])).map((d) => core.format(d)), []);
});

// ================================================================ (6) expand geometry (K01 to K05), hand-built skeletons
const K = (x: number, y: number, dir: number, width: number, extra: Partial<Knot> = {}): Knot => ({ at: [x, y], dir, width, ...extra });
const stroke = (knots: Knot[], o: Partial<Stroke> = {}): Skeleton =>
  ({ glyph: "t", master: "regular", items: [{ kind: "stroke", id: "c", closed: false, geometry: "curve", knots, tension: 0.55, cut: "square", ...o }] });
function contours(s: Skeleton): Contour[] {
  const r = core.expand(s);
  assert.deepEqual(errorsOf(r.diagnostics).map((d) => core.format(d)), [], "expand must succeed");
  assert.ok(r.outline, "an outline is expected");
  return r.outline!.contours;
}
const seg = (cs: Contour[], i: number, c = 0) => cs[c]!.segments[i] as { type: string; c1: Pt; c2: Pt; to: Pt };

// Case A: A (0,0) dir 0, B (100,0) dir 45, in.turn -45, out.turn 45, C (100,100) dir 90, widths 20 (h = 10), stroke tension 0.55.
// din = 45 - 45 = 0, dout = 45 + 45 = 90, τ = 90. Miter: h / cos 45 = 10√2 along din + 45 + 90σ = 45 + 90σ:
//   left (σ +1, 135 deg): (100 - 10, 0 + 10) = (90, 10); right (σ -1, -45 deg): (100 + 10, -10) = (110, -10).
// A_r (0,-10), A_l (0,10); C dir 90: right is 0 deg, C_r (110, 100), C_l (90, 100).
const caseA = () => stroke([K(0, 0, 0, 20), K(100, 0, 45, 20, { in: { turn: -45 }, out: { turn: 45 } }), K(100, 100, 90, 20)]);

test("expand K04: 90 degree corner: one mitered point per side, (110,-10) right and (90,10) left, 6 segments", () => {
  const cs = contours(caseA());
  assert.equal(cs.length, 1);
  assert.equal(cs[0]!.segments.length, 6, "2n segments: still one point per side at the corner");
  closePt(cs[0]!.start, [0, -10], "start A_r");
  closePt(seg(cs, 0).to, [110, -10], "B_r");
  closePt(seg(cs, 1).to, [110, 100], "C_r");
  closePt(seg(cs, 2).to, [90, 100], "C_l");
  closePt(seg(cs, 3).to, [90, 10], "B_l");
  closePt(seg(cs, 4).to, [0, 10], "A_l");
  closePt(seg(cs, 5).to, [0, -10], "back to A_r");
});

test("expand K02: 90 degree corner handles use dout leaving B and din arriving at B, on both sides (fallback d/3, parallel tangents)", () => {
  const cs = contours(caseA());
  // seg0 A_r (0,-10) -> B_r (110,-10): tangent leaving A (1,0), arriving at B along din 0: (1,0). Parallel: d/3 = 110/3.
  closePt(seg(cs, 0).c1, [110 / 3, -10], "seg0 c1");
  closePt(seg(cs, 0).c2, [110 - 110 / 3, -10], "seg0 c2 (along din, not dir 45)");
  // seg1 B_r (110,-10) -> C_r (110,100): leaving B along dout 90 (0,1), arriving at C (0,1). d = 110.
  closePt(seg(cs, 1).c1, [110, -10 + 110 / 3], "seg1 c1 (along dout)");
  closePt(seg(cs, 1).c2, [110, 100 - 110 / 3], "seg1 c2");
  // seg3 C_l (90,100) -> B_l (90,10): leaving C at 90 + 180 = 270 (0,-1); arriving at B along dout + 180 = 270. d = 90, d/3 = 30.
  closePt(seg(cs, 3).c1, [90, 70], "seg3 c1");
  closePt(seg(cs, 3).c2, [90, 40], "seg3 c2 (B's out direction + 180)");
  // seg4 B_l (90,10) -> A_l (0,10): leaving B at din + 180 = 180 (-1,0); arriving at A at 180. d = 90, d/3 = 30.
  closePt(seg(cs, 4).c1, [60, 10], "seg4 c1 (B's in direction + 180, not its out)");
  closePt(seg(cs, 4).c2, [30, 10], "seg4 c2");
});

// The hook (widths 0, so every side is the centre line): A (0,0) dir 0, B (100,100) dir 45, in { turn 45 → din 90, scale 0.5 },
// out { turn 135 → dout 180, scale 1.5 }, C (0,200) dir 90. Stroke tension 0.5: in side 0.25, out side 0.75.
//   seg0 A -> B: tA (1,0), tB din (0,1); M = (100,0), |AM| = |BM| = 100. c1 = (50,0); c2 = B - 0.25*100*(0,1) = (100,75).
//   seg1 B -> C: tB dout (-1,0), tC (0,1); M = (0,100), 100 and 100. c1 = B + 75*(-1,0) = (25,100); c2 = C - 50*(0,1) = (0,150).
//   seg3 C -> B (left, backwards): leaving C at 90+180 = 270 (0,-1); arriving at B along dout+180 = 0 (1,0). M = (0,100).
//        c1 = (0,150) with C's tension; c2 = B - 75*(1,0) = (25,100) with B's out tension.
//   seg4 B -> A: leaving B along din+180 = 270 (0,-1); arriving at A at 180 (-1,0). M = (100,0). c1 = (100,75) (in tension); c2 = (50,0).
const hook = (o: Partial<Knot> = {}, s: Partial<Stroke> = {}) =>
  stroke([K(0, 0, 0, 0), K(100, 100, 45, 0, { in: { turn: 45, scale: 0.5 }, out: { turn: 135, scale: 1.5 }, ...o }), K(0, 200, 90, 0)], { tension: 0.5, ...s });

test("expand K02 hook: the right side leaves B along dout and arrives along din; the left side uses the same, turned 180", () => {
  const cs = contours(hook());
  closePt(seg(cs, 0).c1, [50, 0], "seg0 c1");
  closePt(seg(cs, 0).c2, [100, 75], "seg0 c2 arrives at B along din 90");
  closePt(seg(cs, 0).to, [100, 100], "seg0 to");
  closePt(seg(cs, 1).c1, [25, 100], "seg1 c1 leaves B along dout 180");
  closePt(seg(cs, 1).c2, [0, 150], "seg1 c2");
  closePt(seg(cs, 3).c1, [0, 150], "seg3 c1");
  closePt(seg(cs, 3).c2, [25, 100], "seg3 c2 arrives at B along dout + 180");
  closePt(seg(cs, 4).c1, [100, 75], "seg4 c1 leaves B along din + 180");
  closePt(seg(cs, 4).c2, [50, 0], "seg4 c2");
});

test("expand K03 hook: scale multiplies the knot's own tension (B tension 0.4: in 0.2 → 20, out 0.6 → 60)", () => {
  const cs = contours(hook({ tension: 0.4 }));
  closePt(seg(cs, 0).c2, [100, 80], "seg0 c2 = B - 20*(0,1)");
  closePt(seg(cs, 1).c1, [40, 100], "seg1 c1 = B + 60*(-1,0)");
  closePt(seg(cs, 3).c2, [40, 100], "seg3 c2");
  closePt(seg(cs, 4).c1, [100, 80], "seg4 c1");
  // the other knots keep the stroke's 0.5
  closePt(seg(cs, 0).c1, [50, 0], "seg0 c1");
  closePt(seg(cs, 1).c2, [0, 150], "seg1 c2");
});

test("expand K03 hook: with a stroke tension of 0 the side tensions are 0 × scale = 0 (handles on the points)", () => {
  const cs = contours(hook({}, { tension: 0 }));
  closePt(seg(cs, 0).c2, [100, 100], "seg0 c2 on B");
  closePt(seg(cs, 1).c1, [100, 100], "seg1 c1 on B");
});

// Fallback (parallel tangents): F0 (0,0), F1 (90,30), F2 (180,60), all dir 0, widths 0, stroke tension 0.55.
// Each segment has d = sqrt(90² + 30²) = sqrt(9000); d3 = d / 3. A side's fallback handle is d3 × (side tension / stroke tension), at most d.
const d9 = Math.sqrt(9000), d3 = d9 / 3;
const fall = (o: Partial<Knot>, s: Partial<Stroke> = {}) => stroke([K(0, 0, 0, 0), K(90, 30, 0, 0, o), K(180, 60, 0, 0)], s);

test("expand K03 fallback: in.scale 2 with no own tension doubles only the arriving handle at F1 (2 d3); out stays d3", () => {
  const cs = contours(fall({ in: { scale: 2 } }));
  closePt(seg(cs, 0).c1, [d3, 0], "seg0 c1");
  closePt(seg(cs, 0).c2, [90 - 2 * d3, 30], "seg0 c2 = F1 - 2 d3 (1,0)");
  closePt(seg(cs, 1).c1, [90 + d3, 30], "seg1 c1 (out side, no scale)");
  closePt(seg(cs, 1).c2, [180 - d3, 60], "seg1 c2");
  // left side: seg3 F2 -> F1 arrives at F1 with F1's out side; seg4 F1 -> F0 leaves F1 with F1's in side.
  closePt(seg(cs, 3).c2, [90 + d3, 30], "seg3 c2");
  closePt(seg(cs, 4).c1, [90 - 2 * d3, 30], "seg4 c1 (in side, scale 2)");
});

test("expand K03 fallback: own tension 0.275 with in.scale 2 gives 0.55 / 0.55 = d3 on the in side and 0.275 / 0.55 = d3/2 on the out side", () => {
  const cs = contours(fall({ tension: 0.275, in: { scale: 2 } }));
  closePt(seg(cs, 0).c2, [90 - d3, 30], "seg0 c2");
  closePt(seg(cs, 1).c1, [90 + d3 / 2, 30], "seg1 c1");
});

test("expand K03 fallback: a scaled handle is capped at d (in.scale 10 gives 10 d3 > d, so d)", () => {
  const cs = contours(fall({ in: { scale: 10 } }));
  closePt(seg(cs, 0).c2, [90 - d9, 30], "seg0 c2 = F1 - d (1,0)");
});

test("expand K03 fallback: with a stroke tension of 0 the fallback is not scaled (in.scale 2 still gives d3)", () => {
  const cs = contours(fall({ in: { scale: 2 } }, { tension: 0 }));
  closePt(seg(cs, 0).c2, [90 - d3, 30], "seg0 c2");
  closePt(seg(cs, 1).c1, [90 + d3, 30], "seg1 c1");
});

test("expand K04 / K01: τ = -20 from in.turn -170 and out.turn 170 (340 reduced): side points at h / cos 10 straight across", () => {
  // B (100,0) dir 180: din = 10, dout = 350, τ = 340 - 360 = -20. Direction din + τ/2 + 90σ = 90σ.
  // h = 10: left (100, 10 / cos 10), right (100, -10 / cos 10).
  const cs = contours(stroke([K(0, 0, 0, 20), K(100, 0, 180, 20, { in: { turn: -170 }, out: { turn: 170 } }), K(200, 0, 0, 20)]));
  const m = 10 / Math.cos(rad(10));
  closePt(seg(cs, 0).to, [100, -m], "B_r");
  closePt(seg(cs, 3).to, [100, m], "B_l");
  assert.equal(cs[0]!.segments.length, 6);
});

test("expand K04: τ = 0 gives today's side point at direction din (dir 0 with both turns 30 = dir 30 without them)", () => {
  const a = contours(stroke([K(0, 0, 0, 20), K(100, 0, 0, 20, { in: { turn: 30 }, out: { turn: 30 } }), K(200, 100, 90, 20)]));
  const b = contours(stroke([K(0, 0, 0, 20), K(100, 0, 30, 20), K(200, 100, 90, 20)]));
  nearDeep(a, b, "contours");
});

test("expand: in { turn 0, scale 1 } and out { scale 1 } change nothing in the geometry (with and without an own tension)", () => {
  const plain = (t?: number) => K(100, 0, 30, 20, t === undefined ? {} : { tension: t });
  const ends = (mid: Knot) => stroke([K(0, 0, 0, 20), mid, K(200, 100, 90, 20)]);
  nearDeep(contours(ends({ ...plain(), in: { turn: 0, scale: 1 }, out: { scale: 1 } })), contours(ends(plain())), "no own tension");
  nearDeep(contours(ends({ ...plain(0.3), in: { turn: 0, scale: 1 }, out: { turn: 0 } })), contours(ends(plain(0.3))), "own tension 0.3");
  // the fallback too: F1 with scale 1 on both sides
  nearDeep(contours(fall({ in: { scale: 1 }, out: { scale: 1, turn: 0 } })), contours(fall({})), "fallback");
});

// Closed square, counterclockwise: K0 (0,0) dir 315, K1 (100,0) dir 45, K2 (100,100) dir 135, K3 (0,100) dir 225, each in.turn -45,
// out.turn 45: din/dout K0 270/0, K1 0/90, K2 90/180, K3 180/270, τ = 90 at every knot. Width 20, h = 10, miter 10√2:
//   right (outer) at din + 45 - 90: K0 225 → (-10,-10), K1 -45 → (110,-10), K2 45 → (110,110), K3 135 → (-10,110).
//   left (counter) at din + 45 + 90: K0 45 → (10,10), K1 135 → (90,10), K2 225 → (90,90), K3 315 → (10,90).
// Outer K0_r -> K1_r: leaving along dout(K0) 0, arriving along din(K1) 0, parallel: d = 120, d/3 = 40: c1 (30,-10), c2 (70,-10).
// Counter K1_l -> K0_l: leaving K1 along din(K1) + 180 = 180, arriving at K0 along dout(K0) + 180 = 180: d = 80: c1 (90 - 80/3, 10), c2 (10 + 80/3, 10).
test("expand K02/K04/K08 closed square: every knot of a closed stroke may be a corner; outer and counter are mitered squares", () => {
  const sq = { in: { turn: -45 }, out: { turn: 45 } };
  const cs = contours(stroke([K(0, 0, 315, 20, sq), K(100, 0, 45, 20, sq), K(100, 100, 135, 20, sq), K(0, 100, 225, 20, sq)], { closed: true }));
  assert.equal(cs.length, 2, "outer and counter");
  assert.deepEqual(cs.map((c) => c.segments.length), [4, 4]);
  assert.deepEqual(cs.map((c) => c.segments.map((s) => s.type)), [["curve", "curve", "curve", "curve"], ["curve", "curve", "curve", "curve"]]);
  const outer = cs.find((c) => !c.id.endsWith(".counter"))!, counter = cs.find((c) => c.id.endsWith(".counter"))!;
  assert.ok(outer && counter, "contour ids <id> and <id>.counter");
  const want = (got: Pt[], exp: Pt[], what: string) => { assert.equal(got.length, exp.length, what); sortPts(exp).forEach((p, i) => closePt(got[i], p, `${what}[${i}]`)); };
  want(onCurve([outer]), [[-10, -10], [110, -10], [110, 110], [-10, 110]], "outer points");
  want(onCurve([counter]), [[10, 10], [90, 10], [90, 90], [10, 90]], "counter points");
  const segTo = (c: Contour, to: Pt) => c.segments.find((s) => Math.abs(s.to[0] - to[0]) < 1e-9 && Math.abs(s.to[1] - to[1]) < 1e-9);
  const o = segTo(outer, [110, -10]);
  assert.ok(o, "outer segment ending at K1_r");
  closePt(o.c1, [30, -10], "outer c1");
  closePt(o.c2, [70, -10], "outer c2");
  const k = segTo(counter, [10, 10]);
  assert.ok(k, "counter segment ending at K0_l");
  closePt(k.c1, [90 - 80 / 3, 10], "counter c1");
  closePt(k.c2, [10 + 80 / 3, 10], "counter c2");
});

test("expand K05: in/out never change the number of contours, points or segment types", () => {
  const types = (s: Skeleton) => contours(s).map((c) => c.segments.map((g) => g.type));
  assert.deepEqual(types(caseA()), types(stroke([K(0, 0, 0, 20), K(100, 0, 45, 20), K(100, 100, 90, 20)])));
  assert.deepEqual(types(hook()), types(stroke([K(0, 0, 0, 0), K(100, 100, 45, 0), K(0, 200, 90, 0)], { tension: 0.5 })));
  assert.deepEqual(types(fall({ tension: 0.1, in: { scale: 3 }, out: { turn: 20 } })), types(fall({})));
});

test("expand: output is deterministic (the same corner skeleton twice gives deep-equal contours)", () => {
  assert.deepEqual(contours(caseA()), contours(caseA()));
  assert.deepEqual(contours(hook({ tension: 0.4 })), contours(hook({ tension: 0.4 })));
});

// ================================================================ (7) place: K10 transforms, K11 ports, K12 output
test("place: the Case A part gives the hand-computed mitered outline through the whole pipeline", () => {
  const cs = built(["{ id: t, part: ck }"]);
  const want: Pt[] = [[0, -10], [110, -10], [110, 100], [90, 100], [90, 10], [0, 10]];
  const got = onCurve(cs);
  assert.equal(got.length, 6);
  sortPts(want).forEach((p, i) => closePt(got[i], p, `point ${i}`));
});

test("place K12: in/out appear only when given, holding only the fields given, evaluated; turn rounded to 9 decimals, never reduced", () => {
  const [s] = placed(["{ id: t, part: ck12 }"]);
  const k = s!.knots;
  assert.deepEqual(k.map((x) => x.name), ["k0", "k1", "k2", "k3", "k4"]);
  for (const i of [0, 4]) { assert.equal(has(k[i]!, "in"), false, `k${i} in`); assert.equal(has(k[i]!, "out"), false, `k${i} out`); }
  assert.deepEqual(k[1]!.in, { scale: 0.8 }, "k1 in: scale only, no turn filled in");
  assert.deepEqual(k[1]!.out, { turn: 400 }, "k1 out: 400 stays 400 (not 40), no scale filled in");
  assert.deepEqual(k[2]!.in, { turn: -170 }, "k2 in: -170 stays -170 (not 190)");
  assert.deepEqual(k[2]!.out, { turn: 170 });
  assert.deepEqual(k[3]!.in, { turn: 3.333333333 }, "k3 in: 10 / 3 rounded to 9 decimals");
  assert.equal(has(k[3]!, "out"), false, "k3 out");
  // knots without in/out in the other test parts have no keys either
  const [c] = placed(["{ id: t, part: ck }"]);
  for (const n of ["a", "c"]) { const x = knotOf(c!, n); assert.equal(has(x, "in"), false, n); assert.equal(has(x, "out"), false, n); }
  assert.deepEqual(knotOf(c!, "corner").in, { turn: -45 });
  assert.deepEqual(knotOf(c!, "corner").out, { turn: 45 });
});

test("place K12: output is deterministic (two runs give the same bytes)", () => {
  const once = () => JSON.stringify(placedSk(["{ id: t, part: ck12 }", "{ id: h, part: ch }"]));
  assert.equal(once(), once());
});

test("place K10: a flip of an open stroke negates every turn and never swaps in/out; plain knots stay plain; `both` changes nothing", () => {
  // Case A corner: dir 45, in.turn -45, out.turn 45. horizontal: dir 180 - 45 = 135; vertical: -45 → 315; both: 45 + 180 = 225.
  const cases: [string, number, number, number][] = [["horizontal", 135, 45, -45], ["vertical", 315, 45, -45], ["both", 225, -45, 45]];
  for (const [f, dir, tin, tout] of cases) {
    const [s] = placed([`{ id: t, part: ck, flip: ${f} }`]);
    assert.deepEqual(s!.knots.map((x) => x.name), ["a", "corner", "c"], `${f}: an open stroke keeps its knot order`);
    const k = knotOf(s!, "corner");
    close(k.dir, dir, `${f} dir`);
    assert.deepEqual(Object.keys(k.in ?? {}), ["turn"], `${f}: in holds only turn`);
    assert.deepEqual(Object.keys(k.out ?? {}), ["turn"], `${f}: out holds only turn`);
    close(k.in?.turn, tin, `${f} in.turn`);
    close(k.out?.turn, tout, `${f} out.turn`);
    for (const n of ["a", "c"]) { const x = knotOf(s!, n); assert.equal(has(x, "in") || has(x, "out"), false, `${f}: ${n} stays plain`); }
  }
});

test("place K10: a flipped corner is the mirror image of the unflipped one (horizontal: x → -x; vertical: y → -y)", () => {
  // Case A points (0,-10) (110,-10) (110,100) (90,100) (90,10) (0,10), mirrored. Hand check of the horizontal corner: dir 135, din 180,
  // dout 90, τ = -90; right at din + τ/2 - 90 = 45: (-100 + 10, 10) = (-90, 10); left at 225: (-110, -10). Both are mirrors of Case A's.
  const base: Pt[] = [[0, -10], [110, -10], [110, 100], [90, 100], [90, 10], [0, 10]];
  for (const [f, mx, my] of [["horizontal", -1, 1], ["vertical", 1, -1]] as const) {
    const got = onCurve(built([`{ id: t, part: ck, flip: ${f} }`]));
    const want = sortPts(base.map(([x, y]) => [mx * x, my * y] as Pt));
    assert.equal(got.length, want.length, f);
    want.forEach((p, i) => closePt(got[i], p, `${f} point ${i}`));
  }
});

test("place K10: translate, one attach (rotate) and two attaches (similarity) carry turn and scale unchanged", () => {
  const check = (s: Stroke, what: string) => {
    assert.deepEqual(knotOf(s, "b").in, { turn: 45, scale: 0.5 }, `${what} in`);
    assert.deepEqual(knotOf(s, "b").out, { turn: 135, scale: 1.5 }, `${what} out`);
  };
  check(placed(["{ id: h, part: ch, at: [5 * u, 7 * u] }"])[0]!, "translate");
  // one attach, smooth: s runs (0,0) -> (30,40), so the hook's port a (dir 0) is turned by atan2(40, 30).
  const one = placed(["{ id: s, part: ln, with: { dx: 3 * u, dy: 4 * u } }", "{ id: h, part: ch, attach: { a: s.end }, join: smooth }"]);
  const h1 = one.find((i) => i.id === "h")!;
  check(h1, "one attach");
  const turned = (Math.atan2(40, 30) * 180) / Math.PI;
  assert.ok(Math.abs(((knotOf(h1, "b").dir - (45 + turned) + 540) % 360) - 180) < 1e-6, "the rotation really happened (dir rotated, turns not)");
  // two attaches: the hook's a (0,0) and c (0,200) land on tg.start (100,0) and tg.end (100,500): a similarity with scale 2.5.
  const two = placed(["{ id: tg, part: ln, with: { dy: 50 * u }, at: [10 * u, 0] }", "{ id: h, part: ch, attach: { a: tg.start, c: tg.end } }"]);
  const h2 = two.find((i) => i.id === "h")!;
  check(h2, "two attaches");
  closePt(knotOf(h2, "c").at, [100, 500], "the similarity really happened");
});

test("place K10: a trimmed corner stroke keeps its knots' in/out, and the trimmed glyph still builds", () => {
  const files = zk(["{ id: t, part: ck, trim: [{ end: end, to: { y: 9 * u } }] }"]);
  const sk = core.place(bound(files), "zk", "regular");
  assert.deepEqual(errorsOf(sk.diagnostics).map((d) => core.format(d)), []);
  const k = knotOf(sk.skeleton!.items[0]!, "corner");
  assert.deepEqual(k.in, { turn: -45 });
  assert.deepEqual(k.out, { turn: 45 });
  const r = core.expand(sk.skeleton!);
  assert.deepEqual(errorsOf(r.diagnostics).map((d) => core.format(d)), []);
});

test("place K11: a named corner knot's port keeps the knot's dir and width (45 and 20, not din 0 or dout 90); flipped: 135", () => {
  const sk = placedSk(["{ id: t, part: ck }"]);
  const p = sk.ports?.["t"]?.["corner"];
  assert.ok(p, "port t.corner");
  closePt(p!.at, [100, 0], "at");
  close(p!.dir, 45, "dir");
  close(p!.width, 20, "width");
  const f = placedSk(["{ id: t, part: ck, flip: horizontal }"]).ports?.["t"]?.["corner"];
  assert.ok(f, "flipped port");
  close(f!.dir, 135, "flipped dir is the knot's 180 - 45, not din 180 or dout 90");
});

test("place K11: a later instance can attach to a corner knot's port and gets the knot's dir (45)", () => {
  // `ln` with dx = 50 runs along +x (start dir 0); attached at t.corner with join smooth it is turned to the port's dir 45.
  const items = placed(["{ id: t, part: ck }", "{ id: s, part: ln, with: { dx: 5 * u }, attach: { start: t.corner }, join: smooth }"]);
  const s = items.find((i) => i.id === "s")!;
  closePt(s.knots[0]!.at, [100, 0], "attached at the corner");
  close(s.knots[0]!.dir, 45, "the line runs along the knot's dir");
});

test("place K05: a corner whose turn and width change per master gives the same contours, points and segment types in every master", () => {
  // out.turn = 30 + stem / u: regular 30 + 87.36/10 = 38.736; bold 30 + 150.8/10 = 45.08
  // (stem = 0.168 * x_height and 0.29 * x_height, x_height = 0.52 * upm = 520 in grotesque.yaml).
  close(knotOf(placed(["{ id: t, part: cm }"], "regular")[0]!, "corner").out?.turn, 38.736, "regular turn");
  close(knotOf(placed(["{ id: t, part: cm }"], "bold")[0]!, "corner").out?.turn, 45.08, "bold turn");
  const shapeOf = (part: string, m: string) => built([`{ id: t, part: ${part} }`], m).map((c) => c.segments.map((s) => s.type));
  const ref = shapeOf("cm0", "regular");
  for (const m of MASTERS) assert.deepEqual(shapeOf("cm", m), ref, m);
});

// ================================================================ (8) K13 inspect
test("inspect K13: handleIn lies along din with the in side's tension and handleOut along dout with the out side's", () => {
  // Hook, width u: B (100,100), stroke tension 0.5. handleIn = B - 0.25*100*(0,1) = (100,75); handleOut = B + 0.75*100*(-1,0) = (25,100).
  // A's handleOut (50,0) and C's handleIn (0,150) keep the stroke's 0.5.
  const k = inspect(bound(zk(["{ id: h, part: ch }"])), "zk", "regular").instances[0]!.knots;
  closePt(k[1]!.handleIn, [100, 75], "B handleIn");
  closePt(k[1]!.handleOut, [25, 100], "B handleOut");
  closePt(k[0]!.handleOut, [50, 0], "A handleOut");
  closePt(k[2]!.handleIn, [0, 150], "C handleIn");
});

test("inspect K13: with B's own tension 0.4 the handles are 0.2 × 100 and 0.6 × 100: (100,80) and (40,100)", () => {
  const k = inspect(bound(zk(["{ id: h, part: cht }"])), "zk", "regular").instances[0]!.knots;
  closePt(k[1]!.handleIn, [100, 80], "B handleIn");
  closePt(k[1]!.handleOut, [40, 100], "B handleOut");
});

test("inspect K05: a corner changes neither the point count nor the segment types (ck vs the same knots without in/out)", () => {
  const p0 = part("ck0", "  curve:\n    tension: 0.55\n    knots:\n"
    + "      - { name: a, at: [0, 0], dir: 0, width: 2 * u }\n"
    + "      - { name: corner, at: [10 * u, 0], dir: 45, width: 2 * u }\n"
    + "      - { name: c, at: [10 * u, 10 * u], dir: 90, width: 2 * u }\n");
  const a = inspect(bound(zk(["{ id: t, part: ck }"], [p0])), "zk", "regular").instances[0]!;
  const b = inspect(bound(zk(["{ id: t, part: ck0 }"], [p0])), "zk", "regular").instances[0]!;
  assert.equal(a.pointCount, b.pointCount);
  assert.deepEqual(a.segmentTypes, b.segmentTypes);
});
