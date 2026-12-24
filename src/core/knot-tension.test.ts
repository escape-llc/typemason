// Independent tests for the per-knot `tension` (issue #96; SPEC.md section 5 "Knot `tension`", section 6 "Per-knot tension", section 11 inspect).
// Written without reading the implementation. Expected values are hand arithmetic from the SPEC text (shown in comments) or the fixtures.
// Method for place and inspect: test Parts and a test flavor `pl` (u = 10 font units) are added to the sample, as in place.test.ts.
// Method for expand: hand-built skeletons whose knots carry an optional `tension`, as in expand.test.ts.
// Tolerance 1e-9.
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
interface Knot { name?: string; at: Pt; dir: number; width: number; tension?: number; handleIn?: Pt; handleOut?: Pt }
interface Stroke { kind: "stroke"; id: string; closed: boolean; geometry: "line" | "curve"; knots: Knot[]; tension: number; cut: "square" | "flat" }
interface Skeleton { glyph: string; master: string; items: Stroke[] }
interface F { path: string; text: string }
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  bindAll(project: object): { results: { font: string; bound?: object }[]; diagnostics: Diag[] };
  place(bound: unknown, glyph: string, master: string): { skeleton?: Skeleton; diagnostics: Diag[] };
  expand(s: Skeleton): { outline?: { contours: { id: string; start: Pt; segments: any[] }[] }; diagnostics: Diag[] };
  format(d: Diag): string;
}
const core = raw as unknown as Core;
const inspect = inspectGlyph as unknown as (b: object, glyph: string, master: string) => { instances: { id: string; knots: Knot[]; pointCount: number; segmentTypes: string[][] }[]; diagnostics: Diag[] };

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FONT = "first-slice";
const TOL = 1e-9;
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
const close = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= TOL, `${what}: expected ${want}, got ${got}`);
const closePt = (got: Pt | undefined, want: Pt, what: string) => { assert.ok(got, `${what}: missing`); close(got![0], want[0], `${what}.x`); close(got![1], want[1], `${what}.y`); };
const sliceOf = (files: F[], d: Diag): string => {
  const f = files.find((x) => x.path === d.span.file)!;
  const starts = [0];
  for (let i = 0; i < f.text.length; i++) if (f.text[i] === "\n") starts.push(i + 1);
  return f.text.slice(starts[d.span.line - 1]! + d.span.col - 1, starts[d.span.endLine - 1]! + d.span.endCol - 1);
};

// ---------------------------------------------------------------- test parts (u = 10)
// P = (0,0) dir 0 and Q = (100,100) dir 90 meet at M = (100,0): |PM| = 100, |QM| = 100, d = sqrt(20000) = 141.42. Stroke tension 0.5.
const TEST_PARTS: F[] = [
  { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
  part("tk", "  curve:\n    tension: 0.5\n    knots:\n      - { name: foot, at: [0, 0], dir: 0, width: u, tension: 0.8 }\n      - { name: tip, at: [10 * u, 10 * u], dir: 90, width: u }\n"),
  part("tkq", "  curve:\n    tension: 0.5\n    knots:\n      - { name: foot, at: [0, 0], dir: 0, width: u, tension: 0.8 }\n      - { name: tip, at: [10 * u, 10 * u], dir: 90, width: u, tension: 0.2 }\n"),
  part("tk0", "  curve:\n    tension: 0.5\n    knots:\n      - { name: foot, at: [0, 0], dir: 0, width: u }\n      - { name: tip, at: [10 * u, 10 * u], dir: 90, width: u }\n"),
  // parallel tangents: P (0,0), Q (90,30), both dir 0; d = sqrt(9000); fallback handle d/3; P has tension 0.25 = half the stroke's 0.5.
  part("tkp", "  curve:\n    tension: 0.5\n    knots:\n      - { name: foot, at: [0, 0], dir: 0, width: u, tension: 0.25 }\n      - { name: tip, at: [9 * u, 3 * u], dir: 0, width: u }\n"),
  part("tkv", "  params:\n    t: { type: ratio, default: 0.2 }\n  curve:\n    tension: 0.5\n    knots:\n      - { name: foot, at: [0, 0], dir: 0, width: u, tension: t - 0.5 }\n      - { name: tip, at: [10 * u, 10 * u], dir: 90, width: u }\n"),
  part("ln", "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n    w: { type: length, default: u }\n  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n"),
];
function zk(use: string[]): F[] {
  const text = hdr("Glyph", "zk") + "  use:\n" + use.map((u) => `    - ${u}\n`).join("") + "  spacing: { left: straight, right: straight }\n";
  let files: F[] = [...SAMPLE, ...TEST_PARTS, { path: "glyphs/zk.yaml", text }];
  files = edit(files, "fonts/first-slice.yaml", ", s, v]", ", s, v, zk]");
  files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, pl]");
  return files;
}
function bound(files: F[]) {
  const l = core.load(files, SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  const b = core.bind(l.project, FONT);
  assert.deepEqual(errorsOf([...l.diagnostics, ...b.diagnostics]), [], "the test input must bind");
  return b.bound!;
}
function placed(use: string[], master = "regular"): Stroke[] {
  const out = core.place(bound(zk(use)), "zk", master);
  assert.deepEqual(errorsOf(out.diagnostics), [], `place must succeed:\n${show(out.diagnostics)}`);
  return out.skeleton!.items as Stroke[];
}
const has = (k: Knot) => Object.prototype.hasOwnProperty.call(k, "tension");

// ================================================================ (1) schema and fixtures
const VALID = parse(readFileSync(join(ROOT, "fixtures/knot-tension-valid.yaml"), "utf8")) as { file: string; replace: string; by: string }[];
const INVALID = parse(readFileSync(join(ROOT, "fixtures/knot-tension-invalid.yaml"), "utf8")) as { stage: "load" | "bind"; file: string; replace: string; by: string; message: string }[];
assert.ok(VALID.length > 0 && INVALID.length > 0, "vacuous: fixtures empty");
for (const c of VALID)
  test(`fixtures/knot-tension-valid.yaml: ${c.by.slice(-60)} loads and binds with no error`, () => {
    const l = core.load(edit(SAMPLE, c.file, c.replace, c.by), SCHEMA);
    assert.deepEqual(errorsOf(l.diagnostics).map((d) => core.format(d)), []);
    assert.ok(l.project);
    const all = core.bindAll(l.project!);
    assert.deepEqual(errorsOf(all.diagnostics).map((d) => core.format(d)), []);
  });
for (const c of INVALID)
  test(`fixtures/knot-tension-invalid.yaml (${c.stage}): ${c.by.slice(-50)} fails mentioning ${c.message}`, () => {
    const l = core.load(edit(SAMPLE, c.file, c.replace, c.by), SCHEMA);
    let errs = errorsOf(l.diagnostics);
    if (c.stage === "bind") {
      assert.deepEqual(errs, [], "a bare negative literal is a bind error, not a schema error");
      errs = errorsOf(core.bindAll(l.project!).diagnostics);
    }
    assert.ok(errs.length > 0, "an error is expected");
    assert.ok(errs.some((d) => (core.format(d) + d.path).includes(c.message)), `expected an error mentioning ${c.message}, got:\n${show(errs)}`);
  });

// ================================================================ (2) bind
test("bind: a bare negative literal on a Part knot is an error naming the knot, on the literal", () => {
  const files = edit(SAMPLE, "parts/ends.yaml", "- { name: tip, at: [reach, lift], dir: turn, width: taper * weight }", "- { name: tip, at: [reach, lift], dir: turn, width: taper * weight, tension: -0.5 }");
  const l = core.load(files, SCHEMA);
  const errs = errorsOf(core.bindAll(l.project!).diagnostics);
  assert.ok(errs.length >= 1);
  assert.ok(errs.some((d) => sliceOf(files, d).includes("-0.5") && (d.message + d.path).includes("tip")), show(errs));
});

test("bind: a glyph-level knot with a negative literal tension is an error naming that knot; 0 and positive bind", () => {
  const knots = (t: string) => `{ id: s, part: spline, with: { knots: [{ name: ka, at: [0, 0], dir: 0, width: u }, { name: kb, at: [10 * u, 0], dir: 0, width: u, tension: ${t} }] } }`;
  const files = zk([knots("-0.2")]);
  const l = core.load(files, SCHEMA);
  const errs = errorsOf(core.bindAll(l.project!).diagnostics);
  assert.ok(errs.some((d) => (d.message + d.path).includes("kb") && sliceOf(files, d).includes("-0.2")), show(errs));
  for (const ok of ["0", "0.3"]) bound(zk([knots(ok)]));
});

// ================================================================ (3) place
test("place: the tension is carried onto the placed knot, and only the knots that were given one have it", () => {
  const [s] = placed(["{ id: t, part: tk }"]);
  assert.equal(s!.knots[0]!.tension, 0.8);
  assert.equal(has(s!.knots[1]!), false, "a knot without tension has no tension key");
  const [z] = placed(["{ id: t, part: tk0 }"]);
  assert.equal(has(z!.knots[0]!), false);
  assert.equal(has(z!.knots[1]!), false);
});

test("place: a glyph-level knots param carries each knot's tension", () => {
  const [s] = placed(["{ id: s, part: spline, with: { knots: [{ name: ka, at: [0, 0], dir: 0, width: u, tension: 0.3 }, { name: kb, at: [10 * u, 0], dir: 0, width: u }] } }"]);
  assert.equal(s!.knots[0]!.tension, 0.3);
  assert.equal(has(s!.knots[1]!), false);
});

test("place: the tension is an expression of the instance: t = 0.6 gives 0.6 - 0.5 = 0.1 (to 1e-9)", () => {
  const [s] = placed(["{ id: t, part: tkv, with: { t: 0.6 } }"]);
  close(s!.knots[0]!.tension!, 0.1, "tension");
});

test("place: a negative evaluated tension is an error (t = 0.2 gives -0.3) and no skeleton", () => {
  const out = core.place(bound(zk(["{ id: t, part: tkv, with: { t: 0.2 } }"])), "zk", "regular");
  assert.equal(out.skeleton, undefined);
  const errs = errorsOf(out.diagnostics);
  assert.ok(errs.length >= 1, "an error is expected");
  assert.ok(errs.some((d) => /tension/.test(core.format(d))), show(errs));
});

test("place: a flip keeps knot order of an open stroke and each knot keeps its own tension (0.8 on foot, none on tip)", () => {
  for (const f of ["horizontal", "vertical", "both"]) {
    const [s] = placed([`{ id: t, part: tk, flip: ${f} }`]);
    assert.equal(s!.knots[0]!.tension, 0.8, f);
    assert.equal(has(s!.knots[1]!), false, f);
  }
});

test("place: an attach with smooth join rotates the part; both knots keep their tension", () => {
  // a runs (0,0) -> (30,40), dir atan2(40,30); b is attached at its foot to a's end and rotated so foot dir = that.
  const items = placed(["{ id: a, part: ln, with: { dx: 3 * u, dy: 4 * u } }", "{ id: b, part: tkq, attach: { foot: a.end }, join: smooth }"]);
  const b = items.find((i) => i.id === "b")!;
  assert.equal(b.knots[0]!.tension, 0.8);
  assert.equal(b.knots[1]!.tension, 0.2);
  const d0 = items.find((i) => i.id === "a")!.knots[0]!.dir;
  assert.ok(Math.abs(((b.knots[0]!.dir - d0 + 540) % 360) - 180) < 1e-6, "the rotation really happened");
});

test("place: the value is the same in every master when it is a constant (regular and bold)", () => {
  for (const m of ["regular", "bold", "condensed", "bold-condensed"]) assert.equal(placed(["{ id: t, part: tk }"], m)[0]!.knots[0]!.tension, 0.8, m);
});

// ================================================================ (4) expand
// P = (0,0) dir 0, Q = (100,100) dir 90, widths 0 so both sides lie on the centre line. Stroke tension 0.55.
// Right side runs P -> Q: handle leaving P and arriving at Q. Left side runs Q -> P: leaving Q, arriving at P (reversed tangents, same M).
const kn = (x: number, y: number, dir: number, tension?: number): Knot => (tension === undefined ? { at: [x, y], dir, width: 0 } : { at: [x, y], dir, width: 0, tension });
const stroke = (knots: Knot[], o: Partial<Stroke> = {}): Skeleton =>
  ({ glyph: "t", master: "regular", items: [{ kind: "stroke", id: "c", closed: false, geometry: "curve", knots, tension: 0.55, cut: "square", ...o }] });
function contours(s: Skeleton) {
  const r = core.expand(s);
  assert.deepEqual(errorsOf(r.diagnostics), [], show(r.diagnostics));
  assert.ok(r.outline, "an outline is expected");
  return r.outline!.contours;
}
function curve(s: Skeleton, c = 0, i = 0) {
  const seg = contours(s)[c]!.segments[i];
  assert.equal(seg.type, "curve");
  return seg as { c1: Pt; c2: Pt; to: Pt };
}
const P = (t?: number) => kn(0, 0, 0, t), Q = (t?: number) => kn(100, 100, 90, t);

test("expand: with no knot tension the handles are as before (55 and 45)", () => {
  const r = curve(stroke([P(), Q()]));
  closePt(r.c1, [55, 0], "c1");
  closePt(r.c2, [100, 45], "c2");
});

test("expand: a tension on P changes only the handle leaving P (0.8 * 100 = 80); the one arriving at Q is 100 - 55", () => {
  const r = curve(stroke([P(0.8), Q()]));
  closePt(r.c1, [80, 0], "right c1");
  closePt(r.c2, [100, 45], "right c2");
  // left side: Q -> P. Leaving Q uses Q's (unset, 0.55): (100, 45). Arriving at P uses P's 0.8: P - 80*(-1,0) = (80, 0).
  const l = curve(stroke([P(0.8), Q()]), 0, 2);
  closePt(l.c1, [100, 45], "left c1");
  closePt(l.c2, [80, 0], "left c2");
});

test("expand: a tension on Q changes only the handle arriving at Q (0.3 * 100 = 30): c2 = (100, 70)", () => {
  const r = curve(stroke([P(), Q(0.3)]));
  closePt(r.c1, [55, 0], "right c1");
  closePt(r.c2, [100, 70], "right c2");
  const l = curve(stroke([P(), Q(0.3)]), 0, 2);
  closePt(l.c1, [100, 70], "left c1: leaving Q uses Q's tension");
  closePt(l.c2, [55, 0], "left c2");
});

test("expand: both knots carry their own tension (P 0.8, Q 0.3)", () => {
  const r = curve(stroke([P(0.8), Q(0.3)]));
  closePt(r.c1, [80, 0], "c1");
  closePt(r.c2, [100, 70], "c2");
});

test("expand: a knot tension equal to the stroke's changes nothing (0.55 explicit = absent)", () => {
  assert.deepEqual(contours(stroke([P(0.55), Q(0.55)])), contours(stroke([P(), Q()])));
});

test("expand: a knot tension is capped at d: P tension 2 gives |handle| = d = sqrt(20000); Q unchanged", () => {
  const d = Math.sqrt(20000);
  const r = curve(stroke([P(2), Q()]));
  closePt(r.c1, [d, 0], "c1");
  closePt(r.c2, [100, 45], "c2");
});

test("expand: a knot tension of 0 on P puts the handle on the point", () => {
  const r = curve(stroke([P(0), Q()]));
  closePt(r.c1, [0, 0], "c1");
});

test("expand: a knot tension replaces a stroke tension of 0 (meeting case): P 0.5 gives 0.5 * 100 = 50, Q has 0 * 100 = 0", () => {
  const r = curve(stroke([P(0.5), Q()], { tension: 0 }));
  closePt(r.c1, [50, 0], "c1");
  closePt(r.c2, [100, 100], "c2");
});

// Fallback: P = (0,0), Q = (90,30), both dir 0 (parallel). d = sqrt(9000); d3 = d / 3 = 31.622776601683793.
const FP = (t?: number) => kn(0, 0, 0, t), FQ = (t?: number) => kn(90, 30, 0, t);
const d9 = Math.sqrt(9000), d3 = d9 / 3;

test("expand fallback: no knot tension gives d/3 on both handles (as before)", () => {
  const r = curve(stroke([FP(), FQ()]));
  closePt(r.c1, [d3, 0], "c1");
  closePt(r.c2, [90 - d3, 30], "c2");
});

test("expand fallback: P tension 0.275 with stroke 0.55 scales that handle by 0.5: d3 / 2", () => {
  const r = curve(stroke([FP(0.275), FQ()]));
  closePt(r.c1, [d3 / 2, 0], "c1");
  closePt(r.c2, [90 - d3, 30], "c2");
});

test("expand fallback: Q tension 1.1 with stroke 0.55 doubles that handle: c2 = (90 - 2 d3, 30)", () => {
  const r = curve(stroke([FP(), FQ(1.1)]));
  closePt(r.c1, [d3, 0], "c1");
  closePt(r.c2, [90 - 2 * d3, 30], "c2");
  const l = curve(stroke([FP(), FQ(1.1)]), 0, 2);
  closePt(l.c1, [90 - 2 * d3, 30], "left c1 (leaving Q)");
});

test("expand fallback: the scaled handle is capped at d: Q tension 5.5 (ten times) gives c2 = (90 - d, 30)", () => {
  const r = curve(stroke([FP(), FQ(5.5)]));
  closePt(r.c2, [90 - d9, 30], "c2");
});

test("expand fallback: a knot tension equal to the stroke's changes nothing", () => {
  assert.deepEqual(contours(stroke([FP(0.55), FQ(0.55)])), contours(stroke([FP(), FQ()])));
});

test("expand fallback: with a stroke tension of 0 the fallback is not scaled: P tension 0.5 still gives d/3", () => {
  const r = curve(stroke([FP(0.5), FQ()], { tension: 0 }));
  closePt(r.c1, [d3, 0], "c1");
  closePt(r.c2, [90 - d3, 30], "c2");
});

test("expand: point count and segment types are identical with and without knot tensions", () => {
  const types = (s: Skeleton) => contours(s).map((c) => c.segments.map((g) => g.type));
  assert.deepEqual(types(stroke([P(0.9), Q(0.1)])), types(stroke([P(), Q()])));
  assert.deepEqual(types(stroke([FP(0.1), FQ(3)])), types(stroke([FP(), FQ()])));
});

// A ring: four knots counterclockwise, top (50,100) dir 180, left (0,50) dir 270, bottom (50,0) dir 0, right (100,50) dir 90. Stroke tension 0.55.
// Each segment's tangents meet at a corner of the box 50 away from both points (|PM| = |QM| = 50, d = 70.7): handles 27.5 (or the knot's own: top 0.2 -> 10).
// With width 0 the outer and inner contours coincide in position (one runs the other way), so a segment is found whichever way it runs.
test("expand: in a ring each handle takes its own knot's tension (top 0.2): leaving top and arriving at top are 10 long, the others 27.5", () => {
  const ring = (top?: number) => stroke([kn(50, 100, 180, top), kn(0, 50, 270), kn(50, 0, 0), kn(100, 50, 90)], { closed: true });
  const segs = contours(ring(0.2)).flatMap((c) => c.segments).filter((s) => s.type === "curve") as { c1: Pt; c2: Pt }[];
  const near = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
  const found = (a: Pt, b: Pt) => segs.some((s) => (near(s.c1, a) && near(s.c2, b)) || (near(s.c1, b) && near(s.c2, a)));
  // top -> left: leaves top (0.2 * 50 = 10): c1 = (40, 100); arrives at left (0.55 * 50 = 27.5): c2 = (0, 50 + 27.5).
  assert.ok(found([40, 100], [0, 77.5]), "top -> left");
  // left -> bottom: both unset: c1 = (0, 22.5), c2 = (22.5, 0).
  assert.ok(found([0, 22.5], [22.5, 0]), "left -> bottom");
  // right -> top: leaves right (27.5): c1 = (100, 77.5); arrives at top (10): c2 = (50 + 10, 100) = (60, 100).
  assert.ok(found([100, 77.5], [60, 100]), "right -> top");
  const plain = contours(ring()).flatMap((c) => c.segments).map((s) => s.type);
  assert.deepEqual(contours(ring(0.2)).flatMap((c) => c.segments).map((s) => s.type), plain, "same segment types");
});

// ================================================================ (5) inspect
test("inspect: knots carry tension only when given, and handleOut / handleIn follow it", () => {
  const ins = inspect(bound(zk(["{ id: t, part: tk }", "{ id: z, part: tk0 }"])), "zk", "regular");
  const t = ins.instances.find((i) => i.id === "t")!.knots, z = ins.instances.find((i) => i.id === "z")!.knots;
  assert.equal(t[0]!.tension, 0.8);
  assert.equal(has(t[1]!), false);
  assert.equal(has(z[0]!), false);
  assert.equal(has(z[1]!), false);
  // P tension 0.8 -> handleOut = (80, 0). Q has none: stroke 0.5 -> handleIn = (100, 100 - 50) = (100, 50).
  closePt(t[0]!.handleOut, [80, 0], "handleOut of foot");
  closePt(t[1]!.handleIn, [100, 50], "handleIn of tip");
  // without any knot tension: (50, 0) and (100, 50).
  closePt(z[0]!.handleOut, [50, 0], "handleOut without");
  closePt(z[1]!.handleIn, [100, 50], "handleIn without");
});

test("inspect: Q's tension 0.2 sets handleIn = (100, 100 - 20) = (100, 80)", () => {
  const k = inspect(bound(zk(["{ id: t, part: tkq }"])), "zk", "regular").instances[0]!.knots;
  assert.equal(k[1]!.tension, 0.2);
  closePt(k[0]!.handleOut, [80, 0], "handleOut");
  closePt(k[1]!.handleIn, [100, 80], "handleIn");
});

test("inspect fallback: P tension 0.25 with stroke 0.5 halves the d/3 handle: handleOut = (d3 / 2, 0); handleIn of Q = (90 - d3, 30)", () => {
  const k = inspect(bound(zk(["{ id: t, part: tkp }"])), "zk", "regular").instances[0]!.knots;
  closePt(k[0]!.handleOut, [d3 / 2, 0], "handleOut");
  closePt(k[1]!.handleIn, [90 - d3, 30], "handleIn");
});

test("inspect: a knot tension changes neither the point count nor the segment types", () => {
  const a = inspect(bound(zk(["{ id: t, part: tkq }"])), "zk", "regular").instances[0]!;
  const b = inspect(bound(zk(["{ id: t, part: tk0 }"])), "zk", "regular").instances[0]!;
  assert.equal(a.pointCount, b.pointCount);
  assert.deepEqual(a.segmentTypes, b.segmentTypes);
});

// ================================================================ ring: outer and counter contours, every knot a different tension
// Ring knots as in the ring test above (top (50,100) dir 180, left (0,50) dir 270, bottom (50,0) dir 0, right (100,50) dir 90), widths 0,
// stroke tension 0.55, and DIFFERENT knot tensions: top 0.2, left 0.4, bottom 0.6, right 0.8. Every corner point M is 50 from both points of its segment.
// Outer contour (knot order top, left, bottom, right, ccw): a segment P -> Q leaves P with P's tension and arrives at Q with Q's:
//   top -> left:     c1 = (50 - 0.2*50, 100) = (40, 100),   c2 = (0, 50 + 0.4*50) = (0, 70)
//   left -> bottom:  c1 = (0, 50 - 0.4*50) = (0, 30),       c2 = (50 - 0.6*50, 0) = (20, 0)
//   bottom -> right: c1 = (50 + 0.6*50, 0) = (80, 0),       c2 = (100, 50 - 0.8*50) = (100, 10)
//   right -> top:    c1 = (100, 50 + 0.8*50) = (100, 90),   c2 = (50 + 0.2*50, 100) = (60, 100)
// Counter contour runs the other way, knot order top, right, bottom, left (0, 3, 2, 1), with every tangent turned 180 degrees:
//   top -> right:    tangents (1,0) and (0,-1), M = (100,100): c1 = (50 + 0.2*50, 100) = (60, 100),  c2 = (100, 50 + 0.8*50) = (100, 90)
//   right -> bottom: tangents (0,-1) and (-1,0), M = (100,0):  c1 = (100, 50 - 0.8*50) = (100, 10), c2 = (50 + 0.6*50, 0) = (80, 0)
//   bottom -> left:  tangents (-1,0) and (0,1), M = (0,0):     c1 = (50 - 0.6*50, 0) = (20, 0),    c2 = (0, 50 - 0.4*50) = (0, 30)
//   left -> top:     tangents (0,1) and (1,0), M = (0,100):    c1 = (0, 50 + 0.4*50) = (0, 70),    c2 = (50 - 0.2*50, 100) = (40, 100)
// A handle taken from the wrong knot (for instance the counter using knot order 0,1,2,3 for the tensions) changes at least c2 of the first segment.
test("expand ring: the outer and counter contours take each handle's tension from its own knot (all four tensions different)", () => {
  const ks = [kn(50, 100, 180, 0.2), kn(0, 50, 270, 0.4), kn(50, 0, 0, 0.6), kn(100, 50, 90, 0.8)];
  const segs = contours(stroke(ks, { closed: true })).flatMap((c) => c.segments).filter((s) => s.type === "curve") as { c1: Pt; c2: Pt; to: Pt }[];
  const find = (to: Pt, c1: Pt, c2: Pt) => segs.some((s) => Math.abs(s.to[0] - to[0]) < 1e-9 && Math.abs(s.to[1] - to[1]) < 1e-9
    && Math.abs(s.c1[0] - c1[0]) < 1e-9 && Math.abs(s.c1[1] - c1[1]) < 1e-9 && Math.abs(s.c2[0] - c2[0]) < 1e-9 && Math.abs(s.c2[1] - c2[1]) < 1e-9);
  // outer
  assert.ok(find([0, 50], [40, 100], [0, 70]), "outer top -> left");
  assert.ok(find([50, 0], [0, 30], [20, 0]), "outer left -> bottom");
  assert.ok(find([100, 50], [80, 0], [100, 10]), "outer bottom -> right");
  assert.ok(find([50, 100], [100, 90], [60, 100]), "outer right -> top");
  // counter
  assert.ok(find([100, 50], [60, 100], [100, 90]), "counter top -> right");
  assert.ok(find([50, 0], [100, 10], [80, 0]), "counter right -> bottom");
  assert.ok(find([0, 50], [20, 0], [0, 30]), "counter bottom -> left");
  assert.ok(find([50, 100], [0, 70], [40, 100]), "counter left -> top");
});

// ================================================================ trim and two-attach keep each knot's tension (SPEC section 5)
test("trim: a curve stroke trimmed at its end keeps each knot's tension (place and inspect)", () => {
  // tkq: foot tension 0.8, tip tension 0.2. The end side points move along their rails to y = 9u = 90; the knots themselves stay.
  const files = zk(["{ id: t, part: tkq, trim: [{ end: end, to: { y: 9 * u } }] }"]);
  const sk = core.place(bound(files), "zk", "regular");
  assert.deepEqual(errorsOf(sk.diagnostics), [], show(sk.diagnostics));
  const s = sk.skeleton!.items[0]!;
  assert.equal(s.knots[0]!.tension, 0.8);
  assert.equal(s.knots[1]!.tension, 0.2);
  const ins = inspect(bound(files), "zk", "regular");
  assert.deepEqual(errorsOf(ins.diagnostics), [], show(ins.diagnostics));
  const k = ins.instances[0]!.knots;
  assert.equal(k[0]!.tension, 0.8);
  assert.equal(k[1]!.tension, 0.2);
  closePt(k[0]!.handleOut, [80, 0], "handleOut of foot still follows its tension");
  closePt(k[1]!.handleIn, [100, 80], "handleIn of tip still follows its tension");
});

test("two attaches (a similarity): rotate, scale and move leave each knot's tension unchanged (0.8 and 0.2, none stays none)", () => {
  // tg is a line (0,0)-(0,500) at x = 100: ports start (100,0) and end (100,500), 500 apart. tkq's foot (0,0) and tip (100,100) are 141.42 apart: a real similarity.
  const items = placed(["{ id: tg, part: ln, with: { dy: 50 * u }, at: [10 * u, 0] }", "{ id: b, part: tkq, attach: { foot: tg.start, tip: tg.end } }", "{ id: c, part: tk, attach: { foot: tg.start, tip: tg.end } }"]);
  const b = items.find((i) => i.id === "b")!, c = items.find((i) => i.id === "c")!;
  assert.equal(b.knots[0]!.tension, 0.8);
  assert.equal(b.knots[1]!.tension, 0.2);
  assert.equal(c.knots[0]!.tension, 0.8);
  assert.equal(has(c.knots[1]!), false);
  // the similarity is real: b's foot sits on tg.start and its tip on tg.end
  closePt(b.knots[0]!.at, [100, 0], "foot");
  closePt(b.knots[1]!.at, [100, 500], "tip");
});
