// Independent tests for issue #32 (M2b): `place`, evaluating and placing the instances of one glyph in one master into a Skeleton.
// Contract: #14 comment 7897918060, section 3 (and the interfaces in section 1); rulings on #31 and #33 (Stroke.geometry, optional source);
// SPEC.md sections 4 and 5; docs/LAWS.md P01-P04, P11, P13 (and the bind laws B03, B06 as they shape the inputs).
// Written without reading the implementation. Expected values come from hand arithmetic on the contract (shown in comments), SPEC.md, or the sample sources.
//
// Method. Test parts and one test flavor are added to a copy of the sample (the way bind-typing.test.ts builds its glyph "zt").
// The flavor `pl` gives the token `u = 0.01 * upm` = 10 font units (upm is 1000), so every number below is a multiple of 10.
// A test glyph "zp" lists the instances. Port values are read back with the Part `probe`: it is a two-knot curve whose first knot is
// (px, py) with dir pd and width pw, and whose second knot is at x = pd * u. So for `with: { px: a.end.x, ... pd: a.end.dir ... }`
// the probe instance (placed at the origin, unflipped) shows the port's x, y, dir and width, and its second knot shows the dir
// times 10 exactly (so a dir that is not reduced to [0, 360) or is -0 is visible).
//
// Tolerance is 1e-9 everywhere (contract 3.10). Values are never rounded by place.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";

// ---------------------------------------------------------------- the API (the contract, section 1)
interface Span { file: string; line: number; col: number; endLine: number; endCol: number }
interface Src { span: Span; doc: string; path: string; text: string }
interface Diag { severity: "error" | "warning"; span: Span; doc: string; path: string; text: string; message: string }
interface Knot { name?: string; at: readonly [number, number]; dir: number; width: number }
interface Stroke { kind: "stroke"; id: string; closed: boolean; geometry: "line" | "curve"; knots: Knot[]; tension: number; cut: "square" | "flat"; source?: Src }
interface Shape { kind: "shape"; id: string; points: (readonly [number, number])[]; source?: Src }
interface Skeleton { glyph: string; master: string; items: (Stroke | Shape)[] }
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  place(bound: unknown, glyph: string, master: string): { skeleton?: Skeleton; diagnostics: Diag[] };
  format(d: Diag): string;
  NotBoundError: new (...a: any[]) => Error;
}
const core = raw as unknown as Core;

// ---------------------------------------------------------------- helpers (same conventions as bind-typing.test.ts)
type F = { path: string; text: string };
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FONT = "first-slice";
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];
const TOL = 1e-9;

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
function bindFiles(files: F[]) {
  const l = core.load(files, SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  const b = core.bind(l.project, FONT);
  return { bound: b.bound, diags: [...l.diagnostics, ...b.diagnostics] };
}
function offsetOf(text: string, line: number, col: number): number {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const body = text.slice(bom);
  const starts = [0];
  for (let i = 0; i < body.length; i++) if (body[i] === "\n") starts.push(i + 1);
  const start = starts[line - 1];
  assert.ok(line >= 1 && start !== undefined, `line ${line} does not exist`);
  return bom + start + col - 1;
}
const sliceOf = (files: F[], d: { span: Span }): string => {
  const f = files.find((x) => x.path === d.span.file);
  assert.ok(f, `a diagnostic or source names a file that was not given: ${d.span.file}`);
  return f.text.slice(offsetOf(f.text, d.span.line, d.span.col), offsetOf(f.text, d.span.endLine, d.span.endCol));
};
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const part = (name: string, body: string): F => ({ path: `parts/${name}.yaml`, text: hdr("Part", name) + (body.includes("  params:") ? "" : "  params: {}\n") + body });

// ---------------------------------------------------------------- the test parts (u = 10 font units)
const TEST_PARTS: F[] = [
  { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
  // Lines. `ln` square cut from (0,0) to (dx,dy); `lf` the same with a flat cut.
  part("ln", "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n    w: { type: length, default: u }\n  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n"),
  part("lf", "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n    w: { type: length, default: u }\n  line: { from: [0, 0], to: [dx, dy], width: w, cut: flat }\n"),
  // A line with one extra declared port `tag` halfway along x, at the far y, dir 30, width 2u.
  part("lnt", "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n    w: { type: length, default: u }\n  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n  ports:\n    tag: { at: [dx / 2, dy], dir: 30, width: 2 * u }\n"),
  // A line whose declared `start` replaces the automatic one entirely: at (u, 2u), dir 33, width 3u.
  part("lns", "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n    w: { type: length, default: u }\n  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n  ports:\n    start: { at: [u, 2 * u], dir: 33, width: 3 * u }\n"),
  // Curves. `cv`: tension 0.5, knots foot (0,0) dir 90 w u; m (30,40) dir 0 w 2u; tip (60,0) dir 270 w u. `cv0`: no tension given.
  part("cv", "  curve:\n    tension: 0.5\n    knots:\n      - { name: foot, at: [0, 0], dir: 90, width: u }\n      - { name: m, at: [3 * u, 4 * u], dir: 0, width: 2 * u }\n      - { name: tip, at: [6 * u, 0], dir: 270, width: u }\n"),
  part("cv0", "  curve:\n    knots:\n      - { name: foot, at: [0, 0], dir: 90, width: u }\n      - { name: m, at: [3 * u, 4 * u], dir: 0, width: 2 * u }\n      - { name: tip, at: [6 * u, 0], dir: 270, width: u }\n"),
  // Two knots at the same given dir: (0,0) and (30,0), width u.
  part("dk", "  params:\n    pd: { type: ratio }\n  curve:\n    tension: 0.5\n    knots:\n      - { name: a, at: [0, 0], dir: pd, width: u }\n      - { name: b, at: [3 * u, 0], dir: pd, width: u }\n"),
  // Rings: outer box 100 x 200, side 2u = 20, cap u = 10. `rg` has tension 0.5, `rg0` none. Declared ports p (top middle, dir 180) and q (bottom middle, dir 0).
  part("rg", "  ring: { width: 10 * u, height: 20 * u, side: 2 * u, cap: u, tension: 0.5 }\n  ports:\n    p: { at: [5 * u, 20 * u], dir: 180, width: u }\n    q: { at: [5 * u, 0], dir: 0, width: u }\n"),
  part("rg0", "  ring: { width: 10 * u, height: 20 * u, side: 2 * u, cap: u }\n"),
  // Shape: the 40 x 20 rectangle, counterclockwise from the origin. Declared port `corner` at its top right, dir 45, width u.
  part("sh", "  shape:\n    points:\n      - [0, 0]\n      - [4 * u, 0]\n      - [4 * u, 2 * u]\n      - [0, 2 * u]\n  ports:\n    corner: { at: [4 * u, 2 * u], dir: 45, width: u }\n    base: { at: [0, 0], dir: 0, width: u }\n"),
  // A vertical flat stem whose width is the token `stem`, to show per-master numbers.
  part("stm", "  params:\n    weight: { type: length, default: stem }\n  line: { from: [weight / 2, 0], to: [weight / 2, 4 * u], width: weight, cut: flat }\n"),
  // Arbiter addition: two knots 1e-4 apart (more than 1e-9, so legal to pin both).
  part("nr", "  curve:\n    tension: 0.5\n    knots:\n      - { name: a, at: [0, 0], dir: 0, width: u }\n      - { name: b, at: [u / 100000, 0], dir: 0, width: u }\n"),
  // The probe (see the header).
  part("probe", "  params:\n    px: { type: length, default: 0 }\n    py: { type: length, default: 0 }\n    pd: { type: ratio, default: 0 }\n    pw: { type: length, default: 0 }\n  curve:\n    tension: 0.5\n    knots:\n      - { name: v, at: [px, py], dir: pd, width: pw }\n      - { name: o, at: [pd * u, 0], dir: 0, width: 0 }\n"),
];
const probe = (id: string, ref: string) => `{ id: ${id}, part: probe, with: { px: ${ref}.x, py: ${ref}.y, pd: ${ref}.dir, pw: ${ref}.width } }`;

/** The test glyph "zp": one flow-style line per `use` entry. Its doc is Glyph/zp, its file glyphs/zp.yaml. */
function zp(use: string[]): F[] {
  const text = hdr("Glyph", "zp") + "  use:\n" + use.map((u) => `    - ${u}\n`).join("") + "  spacing: { left: straight, right: straight }\n";
  let files: F[] = [...SAMPLE, ...TEST_PARTS, { path: "glyphs/zp.yaml", text }];
  files = edit(files, "fonts/first-slice.yaml", ", s, v]", ", s, v, zp]");
  files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, pl]");
  return files;
}
function bound(files: F[]) {
  const r = bindFiles(files);
  assert.deepEqual(errorsOf(r.diags), [], `the test input must bind:\n${show(errorsOf(r.diags))}`);
  assert.ok(r.bound, "a Bound exists");
  return r.bound!;
}
/** Place glyph `glyph` (default zp) in `master` (default regular); it must succeed. */
function ok(files: F[], master = "regular", glyph = "zp"): Skeleton {
  const out = core.place(bound(files), glyph, master);
  assert.deepEqual(errorsOf(out.diagnostics), [], `place must succeed:\n${show(out.diagnostics)}`);
  assert.ok(out.skeleton, "a skeleton is returned when there are no errors");
  return out.skeleton!;
}
/** Place and expect failure: no skeleton, and at least one error. */
function fails(files: F[], master = "regular") {
  const out = core.place(bound(files), "zp", master);
  assert.equal(out.skeleton, undefined, "no skeleton when there is an error");
  const errs = errorsOf(out.diagnostics);
  assert.ok(errs.length >= 1, "place must report an error");
  return errs;
}

// ---------------------------------------------------------------- readers and comparisons
const close = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= TOL, `${what}: expected ${want}, got ${got}`);
const angDiff = (a: number, b: number) => ((((a - b) % 360) + 540) % 360) - 180;
const sameAngle = (got: number, want: number, what: string) => assert.ok(Math.abs(angDiff(got, want)) <= TOL, `${what}: expected ${want} (mod 360), got ${got}`);
/** A direction after a flip must be in [0, 360) and never -0 (contract 3.4). */
const reducedDir = (got: number, want: number, what: string) => {
  assert.ok(got >= 0 && got < 360, `${what}: ${got} is not in [0, 360)`);
  assert.ok(!Object.is(got, -0), `${what}: -0 must be written as 0`);
  close(got, want, what);
};
const item = (sk: Skeleton, id: string) => {
  const it = sk.items.find((i) => i.id === id);
  assert.ok(it, `no item "${id}" in the skeleton (has ${sk.items.map((i) => i.id).join(", ")})`);
  return it!;
};
const stroke = (sk: Skeleton, id: string): Stroke => {
  const it = item(sk, id);
  assert.equal(it.kind, "stroke", `${id} is a stroke`);
  return it as Stroke;
};
const shapeOf = (sk: Skeleton, id: string): Shape => {
  const it = item(sk, id);
  assert.equal(it.kind, "shape", `${id} is a shape`);
  return it as Shape;
};
type K = [x: number, y: number, dir: number, w: number];
/** Knots equal (position, width, and dir either mod 360 or, with `strict`, exactly reduced). */
function knotsAre(s: Stroke, want: K[], strict: boolean, what = s.id) {
  assert.equal(s.knots.length, want.length, `${what}: knot count`);
  want.forEach((w, i) => {
    const k = s.knots[i]!;
    close(k.at[0], w[0], `${what} knot ${i} x`);
    close(k.at[1], w[1], `${what} knot ${i} y`);
    if (strict) reducedDir(k.dir, w[2], `${what} knot ${i} dir`); else sameAngle(k.dir, w[2], `${what} knot ${i} dir`);
    close(k.width, w[3], `${what} knot ${i} width`);
  });
}
function pointsAre(s: Shape, want: [number, number][], what = s.id) {
  assert.equal(s.points.length, want.length, `${what}: point count`);
  want.forEach((w, i) => { close(s.points[i]![0], w[0], `${what} point ${i} x`); close(s.points[i]![1], w[1], `${what} point ${i} y`); });
}
/** What a probe instance shows: the port's x, y, dir (reduced, read from the second knot), width. */
function portOf(sk: Skeleton, probeId: string, what: string) {
  const s = stroke(sk, probeId);
  assert.equal(s.knots.length, 2, `${what}: probe has two knots`);
  const k0 = s.knots[0]!, k1 = s.knots[1]!;
  return { x: k0.at[0], y: k0.at[1], dirKnot: k0.dir, dir: k1.at[0] / 10, w: k0.width };
}
/** A port is as expected: position, width, and dir strictly in [0, 360). */
function portIs(sk: Skeleton, probeId: string, want: K, what = probeId) {
  const p = portOf(sk, probeId, what);
  close(p.x, want[0], `${what} port x`);
  close(p.y, want[1], `${what} port y`);
  reducedDir(p.dir, want[2], `${what} port dir`);
  close(p.w, want[3], `${what} port width`);
}

// ================================================================ order and shape of the output
test("M2b contract 3.9: items come in use order, one per instance, with the glyph and master named (P01 order of work needs it)", () => {
  const sk = ok(zp([
    "{ id: first, part: sh }",
    "{ id: second, part: ln, with: { dx: 3 * u } }",
    "{ id: third, part: cv }",
    "{ id: fourth, part: rg }",
  ]), "bold");
  assert.equal(sk.glyph, "zp");
  assert.equal(sk.master, "bold");
  assert.deepEqual(sk.items.map((i) => i.id), ["first", "second", "third", "fourth"]);
  assert.deepEqual(sk.items.map((i) => i.kind), ["shape", "stroke", "stroke", "stroke"]);
  // The same instances written in the other order come out in the other order (the order is the file's, not a sort).
  const rev = ok(zp([
    "{ id: fourth, part: rg }",
    "{ id: third, part: cv }",
    "{ id: second, part: ln, with: { dx: 3 * u } }",
    "{ id: first, part: sh }",
  ]));
  assert.deepEqual(rev.items.map((i) => i.id), ["fourth", "third", "second", "first"]);
});

test("M2b contract 1 and 3.9: every item records the use entry that made it (doc, path, exact text, file and line)", () => {
  const entries = [
    "{ id: a, part: ln, with: { dx: 3 * u } }",
    "{ id: b, part: sh, at: [2 * u, u] }",
    "{ id: c, part: rg0 }",
  ];
  const files = zp(entries);
  const sk = ok(files);
  const text = files.find((f) => f.path === "glyphs/zp.yaml")!.text.split("\n");
  entries.forEach((e, i) => {
    const it = sk.items[i]!;
    assert.ok(it.source, `item ${it.id} has a source`);
    const s = it.source!;
    assert.equal(s.doc, "Glyph/zp");
    assert.equal(s.path, `spec.use[${i}]`);
    assert.equal(s.span.file, "glyphs/zp.yaml");
    assert.equal(s.span.line, text.findIndex((l) => l.includes(e)) + 1, "the line of the entry");
    assert.equal(s.text, e, "the exact text of the entry");
    assert.equal(sliceOf(files, s), s.text, "the text is the slice the span points at");
  });
});

// ================================================================ the output forms (section 3.9)
test("M2b contract 3.9: a line is an open two-knot stroke, both knots at the line's dir and width, tension 0, cut as written, geometry line (P10 source)", () => {
  // ln: (0,0) -> (3u,4u) = (30,40), width u = 10, at (2u,u) = (20,10): knots (20,10) and (50,50).
  // dir = atan2(40, 30) = 53.130102354 (a 3-4-5 triangle).
  const sk = ok(zp([
    "{ id: sq, part: ln, with: { dx: 3 * u, dy: 4 * u }, at: [2 * u, u] }",
    "{ id: fl, part: lf, with: { dx: 3 * u, dy: 4 * u }, at: [2 * u, u] }",
  ]));
  for (const [id, cut] of [["sq", "square"], ["fl", "flat"]] as const) {
    const s = stroke(sk, id);
    assert.equal(s.closed, false);
    assert.equal(s.geometry, "line");
    assert.equal(s.tension, 0);
    assert.equal(s.cut, cut);
    knotsAre(s, [[20, 10, 53.130102354, 10], [50, 50, 53.130102354, 10]], false);
  }
});

test("M2b contract 3.9 and 2: a curve is an open stroke, cut square, geometry curve, tension as written (0.5) and 0.55 when none is given", () => {
  // cv at (2u,u) = (20,10): foot (0,0)->(20,10) dir 90 w 10; m (30,40)->(50,50) dir 0 w 20; tip (60,0)->(80,10) dir 270 w 10.
  const sk = ok(zp(["{ id: c, part: cv, at: [2 * u, u] }", "{ id: d, part: cv0, at: [2 * u, u] }"]));
  const want: K[] = [[20, 10, 90, 10], [50, 50, 0, 20], [80, 10, 270, 10]];
  for (const [id, tension] of [["c", 0.5], ["d", 0.55]] as const) {
    const s = stroke(sk, id);
    assert.equal(s.closed, false);
    assert.equal(s.geometry, "curve");
    assert.equal(s.cut, "square");
    close(s.tension, tension, `${id} tension`);
    knotsAre(s, want, false);
  }
});

test("M2b contract 3.9 (ring): a closed four-knot stroke, top left bottom right, dirs 180 270 0 90, centreline inset by half each knot's own width (P12 input)", () => {
  // Ring 100 x 200, side 20, cap 10 (so top and bottom knots are 10 wide, left and right 20 wide).
  //   top    (width/2, height - cap/2)  = (50, 200 - 5)  = (50, 195)  dir 180 w 10
  //   left   (side/2, height/2)         = (10, 100)                   dir 270 w 20
  //   bottom (width/2, cap/2)           = (50, 5)                     dir 0   w 10
  //   right  (width - side/2, height/2) = (100 - 10, 100) = (90, 100) dir 90  w 20
  // Placed at (2u, u) = (20, 10) every point moves by (20, 10).
  const sk = ok(zp(["{ id: r, part: rg, at: [2 * u, u] }", "{ id: r0, part: rg0 }"]));
  const r = stroke(sk, "r");
  assert.equal(r.closed, true);
  assert.equal(r.geometry, "curve");
  assert.equal(r.cut, "square");
  close(r.tension, 0.5, "ring tension");
  knotsAre(r, [[70, 205, 180, 10], [30, 110, 270, 20], [70, 15, 0, 10], [110, 110, 90, 20]], false);
  const r0 = stroke(sk, "r0");
  close(r0.tension, 0.55, "ring default tension");
  knotsAre(r0, [[50, 195, 180, 10], [10, 100, 270, 20], [50, 5, 0, 10], [90, 100, 90, 20]], false);
});

test("M2b contract 3.9 (shape): a shape keeps its points in order", () => {
  // sh: (0,0) (40,0) (40,20) (0,20); at (20,10) every point moves by (20,10).
  const sk = ok(zp(["{ id: s, part: sh, at: [2 * u, u] }"]));
  pointsAre(shapeOf(sk, "s"), [[20, 10], [60, 10], [60, 30], [20, 30]]);
});

test("M2b contract 3.10: values are not rounded in place (tolerance 1e-9, never to whole units)", () => {
  // dx = 10 * u / 3 = 100 / 3 = 33.333333333333...; a rounded result (33) would miss by 0.33.
  const sk = ok(zp(["{ id: t, part: ln, with: { dx: 10 * u / 3 } }"]));
  const s = stroke(sk, "t");
  close(s.knots[1]!.at[0], 100 / 3, "end x");
  assert.notEqual(s.knots[1]!.at[0], Math.round(s.knots[1]!.at[0]), "not a whole number");
});

// ================================================================ automatic ports (section 3.2)
test("M2b contract 3.2 and 3.8: a line has automatic start and end with dir = atan2(to - from) and the line's width, in glyph coordinates", () => {
  // a at (20,10): start (20,10); end (20,10) + (30,40) = (50,50); dir 53.130102354, width 10.
  const sk = ok(zp([
    "{ id: a, part: ln, with: { dx: 3 * u, dy: 4 * u }, at: [2 * u, u] }",
    probe("ps", "a.start"), probe("pe", "a.end"),
  ]));
  portIs(sk, "ps", [20, 10, 53.130102354, 10]);
  portIs(sk, "pe", [50, 50, 53.130102354, 10]);
});

test("M2b contract 3.2 and 3.8: a line's port dir is atan2 reduced to [0, 360): right 0, up 90, left 180, down 270, down-right 315", () => {
  // atan2(dy, dx): (40,0) -> 0; (0,40) -> 90; (-30,0) -> 180 (not -180); (0,-40) -> -90 -> 270; (30,-30) -> -45 -> 315.
  const lines: [string, string, number][] = [
    ["right", "dx: 4 * u", 0], ["up", "dy: 4 * u", 90], ["left", "dx: 0 - 3 * u", 180], ["down", "dy: 0 - 4 * u", 270], ["dr", "dx: 3 * u, dy: 0 - 3 * u", 315],
  ];
  const use = lines.flatMap(([id, w]) => [`{ id: ${id}, part: ln, with: { ${w} } }`, probe(`p_${id}`, `${id}.end`)]);
  const sk = ok(zp(use));
  for (const [id, , dir] of lines) {
    const p = portOf(sk, `p_${id}`, id);
    reducedDir(p.dir, dir, `${id} end dir`);
    sameAngle(p.dirKnot, dir, `${id} end dir as seen on the probe's knot`);
    // The stroke itself also heads that way (mod 360: contract 3.9 says "at the line's dir").
    for (const k of stroke(sk, id).knots) sameAngle(k.dir, dir, `${id} knot dir`);
  }
});

test("M2b contract 3.2: a curve has start, end and one port per named knot (that knot's at, dir, width); start and end are its first and last knots", () => {
  // cv at (2u,u) = (20,10): foot (20,10,90,10); m (30,40)+(20,10) = (50,50,0,20); tip (60,0)+(20,10) = (80,10,270,10).
  const sk = ok(zp([
    "{ id: c, part: cv, at: [2 * u, u] }",
    probe("p_start", "c.start"), probe("p_end", "c.end"), probe("p_foot", "c.foot"), probe("p_m", "c.m"), probe("p_tip", "c.tip"),
  ]));
  portIs(sk, "p_start", [20, 10, 90, 10]);
  portIs(sk, "p_foot", [20, 10, 90, 10]);
  portIs(sk, "p_m", [50, 50, 0, 20]);
  portIs(sk, "p_end", [80, 10, 270, 10]);
  portIs(sk, "p_tip", [80, 10, 270, 10]);
});

test("M2b contract 3.2: a declared port replaces the automatic one of the same name entirely (position, dir and width), and does not change the stroke", () => {
  // lns declares start at (u, 2u) = (10, 20), dir 33, width 3u = 30. Placed at (20,10): declared start is (30, 30).
  // The automatic end stays: (30,40)+(20,10) = (50,50), dir 53.130102354, width 10. The stroke's own knots are untouched: (20,10) and (50,50).
  const sk = ok(zp([
    "{ id: a, part: lns, with: { dx: 3 * u, dy: 4 * u }, at: [2 * u, u] }",
    probe("ps", "a.start"), probe("pe", "a.end"),
  ]));
  portIs(sk, "ps", [30, 30, 33, 30]);
  portIs(sk, "pe", [50, 50, 53.130102354, 10]);
  knotsAre(stroke(sk, "a"), [[20, 10, 53.130102354, 10], [50, 50, 53.130102354, 10]], false);
});

test("M2b contract 3.2: rings and shapes have their declared ports (position and dir), and nothing is invented", () => {
  // rg ports p (5u, 20u) = (50, 200) dir 180 width 10; q (50, 0) dir 0 width 10. sh corner (40, 20) dir 45 width 10. All moved by (20, 10).
  const sk = ok(zp([
    "{ id: r, part: rg, at: [2 * u, u] }", probe("pp", "r.p"), probe("pq", "r.q"),
    "{ id: s, part: sh, at: [2 * u, u] }", probe("pc", "s.corner"),
  ]));
  portIs(sk, "pp", [70, 210, 180, 10]);
  portIs(sk, "pq", [70, 10, 0, 10]);
  portIs(sk, "pc", [60, 30, 45, 10]);
});

test("M2b contract 3.2: a line whose from equals to is an error naming the Part (and the instance), located in a real file", () => {
  const files = zp(["{ id: zero, part: ln }"]); // dx = dy = 0 by default
  const errs = fails(files);
  const d = errs.find((e) => core.format(e).includes("ln"));
  assert.ok(d, `an error names the Part ln:\n${show(errs)}`);
  assert.ok(core.format(d!).includes("zero"), "it names the instance id");
  assert.equal(d!.text, sliceOf(files, d!), "the diagnostic's text is the exact source slice");
  assert.ok(["Glyph/zp", "Part/ln"].includes(d!.doc), `doc is the glyph or the part, not ${d!.doc}`);
});

// ================================================================ order of work: flip, then rotate, then translate (P01)
test("M2b P01 / contract 3.7: `at` translates the part's origin; no `at` or `attach` leaves it on the glyph origin; `at` may use earlier ports", () => {
  // a: vertical line (0,0)->(0,40) at (u,u) = (10,10): end (10,50).
  // b: at [a.end.x, a.end.y] = (10,50); line (0,0)->(30,0): knots (10,50) and (40,50).
  // c: no at: knots (0,0) and (30,0).
  const sk = ok(zp([
    "{ id: a, part: ln, with: { dy: 4 * u }, at: [u, u] }",
    "{ id: b, part: ln, with: { dx: 3 * u }, at: [a.end.x, a.end.y] }",
    "{ id: c, part: ln, with: { dx: 3 * u } }",
  ]));
  knotsAre(stroke(sk, "a"), [[10, 10, 90, 10], [10, 50, 90, 10]], false);
  knotsAre(stroke(sk, "b"), [[10, 50, 0, 10], [40, 50, 0, 10]], false);
  knotsAre(stroke(sk, "c"), [[0, 0, 0, 10], [30, 0, 0, 10]], false);
});

test("M2b P01 / contract 3.4: flip about the part's origin, then translate: open stroke, horizontal, vertical and both (knot order kept, dirs reduced to [0, 360))", () => {
  // cv at (2u,u): own knots foot (0,0,90,10), m (30,40,0,20), tip (60,0,270,10).
  // horizontal: x -> -x, dir -> 180 - dir: foot (0,0) 90 -> 90; m (-30,40) 0 -> 180; tip (-60,0) 270 -> -90 -> 270.
  //   + (20,10): foot (20,10,90), m (-10,50,180), tip (-40,10,270).
  // vertical: y -> -y, dir -> -dir: foot (0,0) 90 -> -90 -> 270; m (30,-40) 0 -> -0 -> 0; tip (60,0) 270 -> -270 -> 90.
  //   + (20,10): foot (20,10,270), m (50,-30,0), tip (80,10,90).
  // both: both rules in turn = dir + 180: foot 270; m 180; tip 450 -> 90; (x,y) -> (-x,-y): foot (0,0), m (-30,-40), tip (-60,0).
  //   + (20,10): foot (20,10,270), m (-10,-30,180), tip (-40,10,90).
  // Widths never change (10, 20, 10). The knot order is foot, m, tip in all three.
  const sk = ok(zp([
    "{ id: h, part: cv, at: [2 * u, u], flip: horizontal }",
    "{ id: v, part: cv, at: [2 * u, u], flip: vertical }",
    "{ id: b, part: cv, at: [2 * u, u], flip: both }",
  ]));
  knotsAre(stroke(sk, "h"), [[20, 10, 90, 10], [-10, 50, 180, 20], [-40, 10, 270, 10]], true);
  knotsAre(stroke(sk, "v"), [[20, 10, 270, 10], [50, -30, 0, 20], [80, 10, 90, 10]], true);
  knotsAre(stroke(sk, "b"), [[20, 10, 270, 10], [-10, -30, 180, 20], [-40, 10, 90, 10]], true);
  for (const id of ["h", "v", "b"]) assert.equal(stroke(sk, id).closed, false);
});

test("M2b P13 / contract 3.4: a flip rounds dirs to 9 decimals before reducing: a result a hair under 0 or 360 becomes 0, never 360 or 359.9999999999", () => {
  // dk with pd = 180.0000000001: horizontal flip gives 180 - 180.0000000001 = -1e-10 -> rounds to -0 -> written 0.
  // dk with pd = 0.0000000001: vertical flip gives -1e-10 -> 0.
  // dk with pd = 359.9999999996: vertical flip gives -359.9999999996 -> rounds to -360.000000000 -> reduces to 0.
  const sk = ok(zp([
    "{ id: a, part: dk, with: { pd: 180.0000000001 }, flip: horizontal }",
    "{ id: b, part: dk, with: { pd: 0.0000000001 }, flip: vertical }",
    "{ id: c, part: dk, with: { pd: 359.9999999996 }, flip: vertical }",
  ]));
  for (const id of ["a", "b", "c"]) for (const k of stroke(sk, id).knots) reducedDir(k.dir, 0, `${id} dir`);
});

test("M2b P13 / contract 3.4 and 3.8: port dir follows the flip: a declared port (tag, dir 30) and the automatic end and start (dir atan2(40,30) = 53.130102354)", () => {
  // lnt dx=30 dy=40 at (20,10). Own: tag (dx/2, dy) = (15,40) dir 30 w 20; start (0,0); end (30,40); line dir theta = 53.130102354.
  // none:       tag (35,50) 30;  end (50,50) theta;                  start (20,10) theta
  // horizontal: x -> -x, dir 180 - d. tag (-15,40)+(20,10) = (5,50) 150;  end (-30,40)+(20,10) = (-10,50) 180 - 53.130102354 = 126.869897646;  start (20,10) 126.869897646
  // vertical:   y -> -y, dir -d.      tag (15,-40)+(20,10) = (35,-30) -30 -> 330; end (30,-40)+(20,10) = (50,-30) -53.130102354 -> 306.869897646; start (20,10) 306.869897646
  // both:       dir + 180.            tag (-15,-40)+(20,10) = (5,-30) 210;  end (-30,-40)+(20,10) = (-10,-30) 233.130102354; start (20,10) 233.130102354
  const cases: [string, string, K, K, K][] = [
    ["n", "", [35, 50, 30, 20], [50, 50, 53.130102354, 10], [20, 10, 53.130102354, 10]],
    ["h", ", flip: horizontal", [5, 50, 150, 20], [-10, 50, 126.869897646, 10], [20, 10, 126.869897646, 10]],
    ["v", ", flip: vertical", [35, -30, 330, 20], [50, -30, 306.869897646, 10], [20, 10, 306.869897646, 10]],
    ["b", ", flip: both", [5, -30, 210, 20], [-10, -30, 233.130102354, 10], [20, 10, 233.130102354, 10]],
  ];
  const use = cases.flatMap(([id, f]) => [
    `{ id: ${id}, part: lnt, with: { dx: 3 * u, dy: 4 * u }, at: [2 * u, u]${f} }`,
    probe(`${id}_tag`, `${id}.tag`), probe(`${id}_end`, `${id}.end`), probe(`${id}_start`, `${id}.start`),
  ]);
  const sk = ok(zp(use));
  for (const [id, , tag, end, start] of cases) {
    portIs(sk, `${id}_tag`, tag);
    portIs(sk, `${id}_end`, end);
    portIs(sk, `${id}_start`, start);
    // The open stroke keeps its order (start first) and both knots head along the flipped line direction.
    knotsAre(stroke(sk, id), [start, end], true, `stroke ${id}`);
  }
});

test("M2b P01 / contract 3.4 (ring): a single-axis flip reverses a ring's knots (first stays first) and adds 180 to every dir; both keeps the order", () => {
  // Ring 100x200 own knots: top (50,195,180,10) left (10,100,270,20) bottom (50,5,0,10) right (90,100,90,20). No `at`.
  // horizontal: x -> -x, dir 180 - d: top (-50,195) 0; left (-10,100) -90 -> 270; bottom (-50,5) 180; right (-90,100) 90.
  //   clockwise now, so reverse after the first: top, right, bottom, left, and add 180 to each dir:
  //   top (-50,195) 180; right (-90,100) 90+180 = 270; bottom (-50,5) 180+180 = 360 -> 0; left (-10,100) 270+180 = 450 -> 90.
  // vertical: y -> -y, dir -d: top (50,-195) -180 -> 180; left (10,-100) -270 -> 90; bottom (50,-5) -0 -> 0; right (90,-100) -90 -> 270.
  //   reverse after the first and add 180: top (50,-195) 360 -> 0; right (90,-100) 270+180 = 450 -> 90; bottom (50,-5) 180; left (10,-100) 90+180 = 270.
  // both: (x,y) -> (-x,-y), dir + 180, no reversal: top (-50,-195) 360 -> 0; left (-10,-100) 450 -> 90; bottom (-50,-5) 180; right (-90,-100) 270.
  // Each result still travels counterclockwise: e.g. horizontal: top heads left (180), the left side (x = -90) heads down (270),
  // the bottom heads right (0), the right side (x = -10) heads up (90).
  const sk = ok(zp([
    "{ id: h, part: rg, flip: horizontal }",
    "{ id: v, part: rg, flip: vertical }",
    "{ id: b, part: rg, flip: both }",
  ]));
  knotsAre(stroke(sk, "h"), [[-50, 195, 180, 10], [-90, 100, 270, 20], [-50, 5, 0, 10], [-10, 100, 90, 20]], true);
  knotsAre(stroke(sk, "v"), [[50, -195, 0, 10], [90, -100, 90, 20], [50, -5, 180, 10], [10, -100, 270, 20]], true);
  knotsAre(stroke(sk, "b"), [[-50, -195, 0, 10], [-10, -100, 90, 20], [-50, -5, 180, 10], [-90, -100, 270, 20]], true);
  for (const id of ["h", "v", "b"]) assert.equal(stroke(sk, id).closed, true);
});

test("M2b P13: a ring's declared ports follow a flip of both axes (no reversal)", () => {
  // rg ports p (50,200) dir 180, q (50,0) dir 0. both: (x,y) -> (-x,-y), dir + 180: p (-50,-200) 360 -> 0; q (-50,-0) 180.
  const sk = ok(zp(["{ id: r, part: rg, flip: both }", probe("pp", "r.p"), probe("pq", "r.q")]));
  portIs(sk, "pp", [-50, -200, 0, 10]);
  portIs(sk, "pq", [-50, 0, 180, 10]);
});

test("M2b contract 3.9: a single-axis flip reverses a shape's points keeping the first first; both does not", () => {
  // sh: (0,0) (40,0) (40,20) (0,20).
  // horizontal: (0,0) (-40,0) (-40,20) (0,20) -> reverse after the first: (0,0) (0,20) (-40,20) (-40,0)   (still counterclockwise: area +800).
  // vertical:   (0,0) (40,0) (40,-20) (0,-20) -> reverse after the first: (0,0) (0,-20) (40,-20) (40,0).
  // both:       (0,0) (-40,0) (-40,-20) (0,-20), no reversal.
  const sk = ok(zp(["{ id: h, part: sh, flip: horizontal }", "{ id: v, part: sh, flip: vertical }", "{ id: b, part: sh, flip: both }"]));
  pointsAre(shapeOf(sk, "h"), [[0, 0], [0, 20], [-40, 20], [-40, 0]]);
  pointsAre(shapeOf(sk, "v"), [[0, 0], [0, -20], [40, -20], [40, 0]]);
  pointsAre(shapeOf(sk, "b"), [[0, 0], [-40, 0], [-40, -20], [0, -20]]);
});

test("M2b P13: a shape's declared port follows the flip (corner (40,20) dir 45)", () => {
  // horizontal: (-40,20) 180-45 = 135. vertical: (40,-20) -45 -> 315. both: (-40,-20) 225.
  const sk = ok(zp([
    "{ id: h, part: sh, flip: horizontal }", probe("ph", "h.corner"),
    "{ id: v, part: sh, flip: vertical }", probe("pv", "v.corner"),
    "{ id: b, part: sh, flip: both }", probe("pb", "b.corner"),
  ]));
  portIs(sk, "ph", [-40, 20, 135, 10]);
  portIs(sk, "pv", [40, -20, 315, 10]);
  portIs(sk, "pb", [-40, -20, 225, 10]);
});

// ================================================================ one attach (section 3.5)
test("M2b P02 / contract 3.5: one attach with join butt (the default) only translates; dirs are unchanged", () => {
  // a: vertical line (0,0)->(0,40); a.end = (0,40).
  // b: line (0,0)->(30,0) with start -> a.end: translate by (0,40): knots (0,40) and (30,40), dir 0.
  // c: cv with its `tip` (60,0) onto a.end (0,40): translate by (-60,40): foot (-60,40,90), m (-30,80,0), tip (0,40,270).
  const sk = ok(zp([
    "{ id: a, part: ln, with: { dy: 4 * u } }",
    "{ id: b, part: ln, with: { dx: 3 * u }, attach: { start: a.end } }",
    "{ id: c, part: cv, attach: { tip: a.end } }",
    "{ id: d, part: ln, with: { dx: 3 * u }, attach: { start: a.end }, join: butt }",
  ]));
  knotsAre(stroke(sk, "b"), [[0, 40, 0, 10], [30, 40, 0, 10]], false);
  knotsAre(stroke(sk, "c"), [[-60, 40, 90, 10], [-30, 80, 0, 20], [0, 40, 270, 10]], false);
  knotsAre(stroke(sk, "d"), [[0, 40, 0, 10], [30, 40, 0, 10]], false);
});

test("M2b P02 / contract 3.5: join smooth rotates so the two dirs are equal and the stroke continues through the join (vertical case, rotation 90)", () => {
  // a: (0,0)->(0,40), dir 90. b: (0,0)->(40,0), own start dir 0. Rotation = target.dir - own.dir = 90 - 0 = 90 ccw.
  // b's end (40,0) -> (0,40); translate by a.end (0,40): knots (0,40) and (0,80), both dir 90.
  const sk = ok(zp([
    "{ id: a, part: ln, with: { dy: 4 * u } }",
    "{ id: b, part: ln, with: { dx: 4 * u }, attach: { start: a.end }, join: smooth }",
    probe("pbs", "b.start"), probe("pae", "a.end"),
  ]));
  knotsAre(stroke(sk, "b"), [[0, 40, 90, 10], [0, 80, 90, 10]], false);
  const bs = portOf(sk, "pbs", "b.start"), ae = portOf(sk, "pae", "a.end");
  reducedDir(bs.dir, 90, "b.start dir");
  sameAngle(bs.dir, ae.dir, "the two dirs are equal after a smooth join");
});

test("M2b P02 / contract 3.5: join smooth, a 3-4-5 rotation: a stroke heading 53.130102354 continues into a horizontal 50 line", () => {
  // a: (0,0)->(30,40), dir phi = 53.130102354, cos phi = 0.6, sin phi = 0.8. a.end = (30,40).
  // b: (0,0)->(50,0), own start dir 0; rotation = phi - 0. b's end (50,0) -> (50*0.6, 50*0.8) = (30,40); + a.end = (60,80).
  // Knots (30,40) and (60,80), both dir 53.130102354. Butt instead: (30,40) and (80,40), dir 0.
  const sk = ok(zp([
    "{ id: a, part: ln, with: { dx: 3 * u, dy: 4 * u } }",
    "{ id: b, part: ln, with: { dx: 5 * u }, attach: { start: a.end }, join: smooth }",
    "{ id: c, part: ln, with: { dx: 5 * u }, attach: { start: a.end } }",
  ]));
  knotsAre(stroke(sk, "b"), [[30, 40, 53.130102354, 10], [60, 80, 53.130102354, 10]], false);
  knotsAre(stroke(sk, "c"), [[30, 40, 0, 10], [80, 40, 0, 10]], false);
});

test("M2b P01 P02 P13 / contract 3.3, 3.5, 3.8: flip, then rotate (smooth), then translate, and a declared port's dir follows all three", () => {
  // a: (0,0)->(0,40), dir 90, a.end = (0,40).
  // b = lnt dx=40 dy=30 (own line dir theta = 36.869897646, tag (20,30) dir 30 w 20), flip horizontal, attach start -> a.end, smooth.
  //  flip:   end (-40,30), tag (-20,30); own start dir 180 - 36.869897646 = 143.130102354; tag dir 150.
  //  rotate: rho = 90 - 143.130102354 = -53.130102354 (cos 0.6, sin -0.8). (x,y) -> (0.6x + 0.8y, -0.8x + 0.6y).
  //          end (-40,30) -> (-24 + 24, 32 + 18) = (0, 50); tag (-20,30) -> (-12 + 24, 16 + 18) = (12, 34); tag dir 150 - 53.130102354 = 96.869897646.
  //  translate by a.end (0,40): start (0,40), end (0,90), tag (12,74).
  // Both knots head 90 (143.130102354 - 53.130102354 = 90).
  const sk = ok(zp([
    "{ id: a, part: ln, with: { dy: 4 * u } }",
    "{ id: b, part: lnt, with: { dx: 4 * u, dy: 3 * u }, flip: horizontal, attach: { start: a.end }, join: smooth }",
    probe("pt", "b.tag"), probe("ps", "b.start"), probe("pe", "b.end"),
  ]));
  knotsAre(stroke(sk, "b"), [[0, 40, 90, 10], [0, 90, 90, 10]], false);
  portIs(sk, "pt", [12, 74, 96.869897646, 20]);
  portIs(sk, "ps", [0, 40, 90, 10]);
  portIs(sk, "pe", [0, 90, 90, 10]);
});

test("M2b P02 / contract 3.5: join smooth with a curve rotates every knot dir by the same angle and keeps widths", () => {
  // a: (0,0)->(40,0), dir 0, a.end = (40,0). b = cv, own start dir 90: rotation 0 - 90 = -90: (x,y) -> (y,-x).
  // foot (0,0) -> (0,0), dir 0; m (30,40) -> (40,-30), dir 0 - 90 -> 270; tip (60,0) -> (0,-60), dir 270 - 90 = 180.
  // translate by (40,0): foot (40,0,0,10), m (80,-30,270,20), tip (40,-60,180,10).
  const sk = ok(zp([
    "{ id: a, part: ln, with: { dx: 4 * u } }",
    "{ id: b, part: cv, attach: { start: a.end }, join: smooth }",
  ]));
  const b = stroke(sk, "b");
  assert.equal(b.geometry, "curve");
  close(b.tension, 0.5, "tension");
  knotsAre(b, [[40, 0, 0, 10], [80, -30, 270, 20], [40, -60, 180, 10]], false);
});

// ================================================================ two attaches (section 3.6)
// t: line (0,0)->(60,80) at (20,10): t.start (20,10), t.end (80,90); the targets are 100 apart, direction 53.130102354 (cos 0.6, sin 0.8).
const T = "{ id: t, part: ln, with: { dx: 6 * u, dy: 8 * u }, at: [2 * u, u] }";

test("M2b P03 P11 P04 / contract 3.6: two attaches apply a similarity; interior knots follow it, dirs are rotated not recomputed, widths do not scale", () => {
  // cv own start (0,0) and tip (60,0) are 60 apart; the targets are 100 apart: scale s = 100/60 = 5/3, rotation phi = 53.130102354.
  // As a complex multiplier: (5/3)(0.6 + 0.8i) = 1 + (4/3)i. A point p = x + yi goes to (20 + 10i) + p * (1 + (4/3)i).
  //   foot (0,0)    -> (20,10).
  //   m    (30,40)  -> (20,10) + (30 + 40i)(1 + 4/3 i): real 30*1 - 40*(4/3) = -70/3, imag 30*(4/3) + 40*1 = 80;
  //                    = (20 - 70/3, 10 + 80) = (-3.333333333333, 90).
  //   tip  (60,0)   -> (20,10) + (60 + 80i) = (80, 90).
  // Dirs rotate by 53.130102354: foot 90 -> 143.130102354; m 0 -> 53.130102354; tip 270 -> 323.130102354.
  // Widths stay 10, 20, 10 (not 16.67, 33.3, 16.67). The tangents at the ends are not forced to the chord (P04): tip dir is 323.13, not 53.13.
  const sk = ok(zp([T, "{ id: b, part: cv, attach: { start: t.start, tip: t.end } }"]));
  const b = stroke(sk, "b");
  knotsAre(b, [[20, 10, 143.130102354, 10], [20 - 70 / 3, 90, 53.130102354, 20], [80, 90, 323.130102354, 10]], false);
  assert.equal(b.geometry, "curve");
  close(b.tension, 0.5, "tension is kept");
});

test("M2b P03 / contract 3.6: the pairs, not the order the keys are written in, decide the result (written the other way gives the same stroke)", () => {
  const a = ok(zp([T, "{ id: b, part: cv, attach: { start: t.start, tip: t.end } }"]));
  const b = ok(zp([T, "{ id: b, part: cv, attach: { tip: t.end, start: t.start } }"]));
  knotsAre(stroke(b, "b"), stroke(a, "b").knots.map((k) => [k.at[0], k.at[1], k.dir, k.width] as K), false);
});

test("M2b P03 P11 / contract 3.6: a flip is applied first, then the similarity", () => {
  // cv flipped vertically: foot (0,0) dir 270; m (30,-40) dir 0; tip (60,0) dir 90. Same pairs, same multiplier 1 + (4/3)i.
  //   m: (30 - 40i)(1 + 4/3 i) = (30 + 160/3) + (40 - 40)i = 83.333333333333 + 0i; + (20,10) = (103.333333333333, 10).
  //   foot (20,10), tip (80,90). Dirs + 53.130102354: foot 323.130102354, m 53.130102354, tip 143.130102354.
  const sk = ok(zp([T, "{ id: b, part: cv, flip: vertical, attach: { start: t.start, tip: t.end } }"]));
  knotsAre(stroke(sk, "b"), [[20, 10, 323.130102354, 10], [20 + 30 + 160 / 3, 10, 53.130102354, 20], [80, 90, 143.130102354, 10]], false);
});

test("M2b P03 P11 / contract 3.6: a line pinned at both ends lands on both targets and keeps its width", () => {
  // ln (0,0)->(30,0) is 30 long; the targets (20,10) and (80,90) are 100 apart (scale 10/3); the width stays u = 10, not 33.3.
  // Both knots head 53.130102354.
  const sk = ok(zp([T, "{ id: b, part: ln, with: { dx: 3 * u }, attach: { start: t.start, end: t.end } }"]));
  knotsAre(stroke(sk, "b"), [[20, 10, 53.130102354, 10], [80, 90, 53.130102354, 10]], false);
});

test("M2b P13 / contract 3.6: every port dir, declared ones included, is rotated by the transform's angle rather than recomputed", () => {
  // lnt dx=30 dy=0 pinned start -> (20,10), end -> (80,90): rotation 53.130102354, scale 100/30 = 10/3.
  // tag is own (15, 0) dir 30, width 20: -> (20,10) + (15 * 10/3) * (0.6 + 0.8i) = (20 + 30, 10 + 40) = (50, 50); dir 30 + 53.130102354 = 83.130102354; width 20 (not scaled).
  const sk = ok(zp([T, "{ id: b, part: lnt, with: { dx: 3 * u }, attach: { start: t.start, end: t.end } }", probe("pt", "b.tag")]));
  portIs(sk, "pt", [50, 50, 83.130102354, 20]);
});

test("M2b contract 3.6: two targets less than 1e-9 apart, or two own ports less than 1e-9 apart, are errors naming both ports", () => {
  // Targets: both attach values are t.start. Own ports start and tip of cv are 60 apart, so only the targets coincide.
  const f1 = zp([T, "{ id: bad, part: cv, attach: { start: t.start, tip: t.start } }"]);
  const e1 = fails(f1);
  assert.ok(e1.some((e) => { const m = core.format(e); return m.includes("bad") && m.includes("start") && m.includes("tip"); }), `names the instance and both ports:\n${show(e1)}`);
  for (const e of e1) assert.equal(e.text, sliceOf(f1, e), "text is the exact source slice");
  // Own ports: cv's automatic `start` and its knot `foot` are both at (0,0); the targets are 100 apart.
  const f2 = zp([T, "{ id: bad2, part: cv, attach: { start: t.start, foot: t.end } }"]);
  const e2 = fails(f2);
  assert.ok(e2.some((e) => { const m = core.format(e); return m.includes("bad2") && m.includes("start") && m.includes("foot"); }), `names the instance and both ports:\n${show(e2)}`);
  for (const e of e2) assert.equal(e.text, sliceOf(f2, e), "text is the exact source slice");
});

test("M2b contract 3.6 (arbiter addition): own ports 1e-4 apart are legal; only less than 1e-9 is an error", () => {
  // a (0,0) and b (0.0001,0) pinned to t.start (20,10) and t.end (80,90): scale 100 / 0.0001 = 1e6, no error.
  const sk = ok(zp([T, "{ id: n, part: nr, attach: { a: t.start, b: t.end } }"]));
  const n = stroke(sk, "n");
  close(n.knots[0]!.at[0], 20, "a lands on the first target");
  close(n.knots[1]!.at[0], 80, "b lands on the second target");
});

test("M2b contract 3.6: two attaches on a ring or on a shape are an error naming the instance (reported by place, or already by bind)", () => {
  for (const use of [
    [T, "{ id: badring, part: rg, attach: { p: t.start, q: t.end } }"],
    [T, "{ id: badshape, part: sh, attach: { base: t.start, corner: t.end } }"],
  ]) {
    const r = bindFiles(zp(use));
    const id = use[1]!.includes("badring") ? "badring" : "badshape";
    let diags: Diag[];
    if (r.bound) { const out = core.place(r.bound, "zp", "regular"); assert.equal(out.skeleton, undefined); diags = out.diagnostics; }
    else diags = r.diags;
    assert.ok(errorsOf(diags).some((d) => core.format(d).includes(id)), `an error names ${id}:\n${show(diags)}`);
  }
});

// ================================================================ all problems, and located
test("M2b rule 7: every problem is reported, each naming its instance, file and exact value; no skeleton", () => {
  const files = zp([
    "{ id: za, part: ln }",
    T,
    "{ id: zb, part: ln, with: { w: 2 * u } }",
    "{ id: zc, part: cv, attach: { start: t.start, tip: t.start } }",
    "{ id: fine, part: ln, with: { dx: 3 * u } }",
  ]);
  const out = core.place(bound(files), "zp", "regular");
  assert.equal(out.skeleton, undefined);
  const errs = errorsOf(out.diagnostics);
  for (const id of ["za", "zb", "zc"]) assert.ok(errs.some((e) => core.format(e).includes(id)), `an error names ${id}:\n${show(errs)}`);
  assert.ok(!errs.some((e) => core.format(e).includes("fine")), "the good instance is not blamed");
  for (const e of errs) {
    assert.equal(e.severity, "error");
    assert.equal(e.text, sliceOf(files, e), "the diagnostic's text is the exact source slice");
    assert.ok(e.doc.length > 0 && e.path.length > 0, "doc and path are named");
  }
});

// ================================================================ masters, the real sample, determinism
test("M2b contract 3.1: numbers come from each master's own tokens (stem 87.36 regular, 150.8 bold: grotesque x_height 520)", () => {
  // stem = 0.168 * x_height = 0.168 * 520 = 87.36 (regular). Bold: 0.29 * 520 = 150.8. stm: (weight/2, 0) -> (weight/2, 40), width weight, flat.
  const files = zp(["{ id: s, part: stm }", probe("ps", "s.end")]);
  const reg = ok(files, "regular"), bold = ok(files, "bold");
  assert.equal(reg.master, "regular");
  assert.equal(bold.master, "bold");
  knotsAre(stroke(reg, "s"), [[43.68, 0, 90, 87.36], [43.68, 40, 90, 87.36]], false);
  knotsAre(stroke(bold, "s"), [[75.4, 0, 90, 150.8], [75.4, 40, 90, 150.8]], false);
  assert.equal(stroke(reg, "s").cut, "flat");
  portIs(reg, "ps", [43.68, 40, 90, 87.36]);
  portIs(bold, "ps", [75.4, 40, 90, 150.8]);
});

test("M2b SPEC 5 sample: .notdef in regular and bold (hand arithmetic from the flavors)", () => {
  // Regular (base + grotesque): x_height = 0.52 * 1000 = 520; cap_height = 1.4 * 520 = 728; stem = 0.168 * 520 = 87.36;
  // hairline = 0.86 * 87.36 = 75.1296; width = x_height = 520. Glyph .notdef has no `case` label, so grotesque's upper-case stem rule does not apply.
  //   left : stem, height 728, weight 75.1296: (37.5648, 0) -> (37.5648, 728), width 75.1296, dir 90, flat.
  //   right: same at (width - hairline, 0) = (444.8704, 0): x = 444.8704 + 37.5648 = 482.4352.
  //   bottom: crossbar length 520, weight hairline (default), at (0, hairline/2) = (0, 37.5648): (0,37.5648) -> (520,37.5648), dir 0, square.
  //   top: at (0, 728 - 37.5648) = (0, 690.4352).
  const reg = ok(SAMPLE, "regular", ".notdef");
  assert.deepEqual(reg.items.map((i) => i.id), ["left", "right", "bottom", "top"]);
  knotsAre(stroke(reg, "left"), [[37.5648, 0, 90, 75.1296], [37.5648, 728, 90, 75.1296]], false);
  knotsAre(stroke(reg, "right"), [[482.4352, 0, 90, 75.1296], [482.4352, 728, 90, 75.1296]], false);
  knotsAre(stroke(reg, "bottom"), [[0, 37.5648, 0, 75.1296], [520, 37.5648, 0, 75.1296]], false);
  knotsAre(stroke(reg, "top"), [[0, 690.4352, 0, 75.1296], [520, 690.4352, 0, 75.1296]], false);
  assert.equal(stroke(reg, "left").cut, "flat");
  assert.equal(stroke(reg, "bottom").cut, "square");
  // Bold: stem = 0.29 * 520 = 150.8; hairline = 0.72 * 150.8 = 108.576; (the rules there name only a, e, s, v and form labels).
  //   left: x = 54.288, width 108.576. right at 520 - 108.576 = 411.424: x = 411.424 + 54.288 = 465.712. bottom y = 54.288; top y = 728 - 54.288 = 673.712.
  const bold = ok(SAMPLE, "bold", ".notdef");
  knotsAre(stroke(bold, "left"), [[54.288, 0, 90, 108.576], [54.288, 728, 90, 108.576]], false);
  knotsAre(stroke(bold, "right"), [[465.712, 0, 90, 108.576], [465.712, 728, 90, 108.576]], false);
  knotsAre(stroke(bold, "bottom"), [[0, 54.288, 0, 108.576], [520, 54.288, 0, 108.576]], false);
  knotsAre(stroke(bold, "top"), [[0, 673.712, 0, 108.576], [520, 673.712, 0, 108.576]], false);
});

test("M2b sample: every glyph of the sample font places without errors in all four masters, with the same items and knot counts in each (rule 5 groundwork)", () => {
  const b = bound(SAMPLE);
  const font = parse(SAMPLE.find((f) => f.path === "fonts/first-slice.yaml")!.text) as { spec: { glyphs: string[] } };
  for (const g of nonEmpty(font.spec.glyphs, "font glyph list")) {
    const shapes = MASTERS.map((m) => {
      const out = core.place(b, g, m);
      assert.deepEqual(errorsOf(out.diagnostics), [], `${g}/${m}:\n${show(out.diagnostics)}`);
      assert.ok(out.skeleton, `${g}/${m} has a skeleton`);
      assert.equal(out.skeleton!.glyph, g);
      assert.equal(out.skeleton!.master, m);
      return out.skeleton!.items.map((i) => (i.kind === "stroke" ? `${i.id}:stroke:${i.closed}:${i.geometry}:${i.knots.length}` : `${i.id}:shape:${i.points.length}`)).join("|");
    });
    for (const s of shapes) assert.equal(s, shapes[0], `${g}: all masters give the same items`);
  }
});

test("M2b rule 8: deterministic (same input, same bytes), and the Bound is not mutated", () => {
  const files = zp([T, "{ id: b, part: cv, flip: vertical, attach: { start: t.start, tip: t.end } }", "{ id: r, part: rg, flip: horizontal, at: [u, u] }", "{ id: s, part: sh, flip: both }"]);
  const bd = bound(files);
  const before = JSON.stringify(bd);
  const one = core.place(bd, "zp", "bold");
  const two = core.place(bd, "zp", "bold");
  assert.ok(one.skeleton && two.skeleton);
  assert.equal(JSON.stringify(one.skeleton), JSON.stringify(two.skeleton));
  assert.equal(JSON.stringify(bd), before, "the Bound is unchanged");
  // A fresh load and bind of the same text gives the same bytes.
  assert.equal(JSON.stringify(core.place(bound(files), "zp", "bold").skeleton), JSON.stringify(one.skeleton));
  // Other masters do not leak into this one.
  core.place(bd, "zp", "regular");
  assert.equal(JSON.stringify(core.place(bd, "zp", "bold").skeleton), JSON.stringify(one.skeleton));
});

test("M2b contract 1: place refuses anything that is not a Bound (NotBoundError)", () => {
  assert.throws(() => core.place({ font: FONT, upm: 1000, docs: {} }, "zp", "regular"), (e: unknown) => e instanceof core.NotBoundError);
  assert.throws(() => core.place(null, "zp", "regular"), (e: unknown) => e instanceof core.NotBoundError);
});
