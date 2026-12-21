// Independent tests for issue #31 (M2a): bind types `with`, `at`, `anchors`, `advance`, port references and Part geometry.
// Contract: #14 comment 7897918060, section 2 (and the bind parts of 3.2, 3.5 and 3.6); SPEC.md sections 2, 4, 5, 10; the schema; docs/LAWS.md B03, B06 (and B04).
// Written without reading the implementation. Expected values come from the contract, SPEC.md, parts/*.yaml, the sample glyphs, or hand reading of the sources below.
// Conventions as in bind.test.ts: every diagnostic is checked by file, doc, path and exact source slice; messages are matched only on names and values, never whole sentences.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, parseAllDocuments } from "yaml";
import * as raw from "./index.ts";

// ---------------------------------------------------------------- the API (as bind.test.ts uses it)
interface Span { file: string; line: number; col: number; endLine: number; endCol: number }
interface Diag { severity: "error" | "warning"; span: Span; doc: string; path: string; text: string; message: string }
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  bindAll(project: object): { results: { font: string; bound?: object }[]; diagnostics: Diag[] };
  resolveGlyph(bound: unknown, glyph: string, master: string): { values?: any; diagnostics: Diag[] };
  format(d: Diag): string;
}
const core = raw as unknown as Core;

// ---------------------------------------------------------------- helpers (copied from bind.test.ts where noted)
type F = { path: string; text: string };
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FONT = "first-slice";
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];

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
function bindFiles(files: F[], font = FONT) {
  const l = core.load(files, SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  const b = core.bind(l.project, font);
  return { project: l.project, bound: b.bound, diags: [...l.diagnostics, ...b.diagnostics], bindDiags: b.diagnostics };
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
const sliceOf = (files: F[], d: Diag): string => {
  const f = files.find((x) => x.path === d.span.file);
  assert.ok(f, `diagnostic names a file that was not given: ${d.span.file}`);
  return f.text.slice(offsetOf(f.text, d.span.line, d.span.col), offsetOf(f.text, d.span.endLine, d.span.endCol));
};
const cmp = (a: Diag, b: Diag): number =>
  (a.span.file < b.span.file ? -1 : a.span.file > b.span.file ? 1 : 0) || a.span.line - b.span.line || a.span.col - b.span.col || (a.message < b.message ? -1 : a.message > b.message ? 1 : 0);
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const matches = (want: string | RegExp, got: string) => (typeof want === "string" ? got === want : want.test(got));

// ---------------------------------------------------------------- fixtures built on the sample
/** The test glyph "zt": one line per `use` entry (flow style, so a slice is one line). Its doc is Glyph/zt, its file glyphs/zt.yaml. */
function zt(use: string[], o: { params?: string; anchors?: string; extra?: F[]; edits?: [string, string, string][]; layers?: string } = {}): F[] {
  const text = hdr("Glyph", "zt") + (o.params ? `  params: ${o.params}\n` : "") + `  use:\n` + use.map((u) => `    - ${u}\n`).join("") + (o.anchors ? `  anchors: ${o.anchors}\n` : "") + "  spacing: { left: straight, right: straight }\n";
  let files: F[] = [...SAMPLE, ...(o.extra ?? []), { path: "glyphs/zt.yaml", text }];
  files = edit(files, "fonts/first-slice.yaml", ", s, v]", ", s, v, zt]");
  if (o.layers) files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", `layers: ${o.layers}`);
  for (const [f, a, b] of o.edits ?? []) files = edit(files, f, a, b);
  return files;
}
const part = (name: string, body: string): F => ({ path: `parts/${name}.yaml`, text: hdr("Part", name) + body });
const styleFlavor = (name: string, body: string): F => ({ path: `flavors/${name}.yaml`, text: hdr("Flavor", name) + `  type: Style\n${body}` });
const withLayer = (files: F[], name: string): F[] => edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", `layers: [base, grotesque, ${name}]`);

interface Exp { file: string; doc: string; path: string | RegExp; slice: string | string[]; msg?: (string | RegExp)[] }
const E = (file: string, doc: string, path: string | RegExp, slice: string | string[], ...msg: (string | RegExp)[]): Exp => ({ file, doc, path, slice, ...(msg.length ? { msg } : {}) });
const Z = (path: string, slice: string, ...msg: (string | RegExp)[]) => E("glyphs/zt.yaml", "Glyph/zt", path, slice, ...msg);
const LEN_RATIO: RegExp[] = [/length/, /ratio/]; // a unit mismatch names both types ("expected/found")

/** The error must be at the named place, exactly once (de-duplicated across masters), with the exact source text; and bind must stay sorted. */
function assertCaught(files: F[], expect: Exp[]) {
  const r = bindFiles(files);
  const errs = errorsOf(r.diags);
  assert.ok(errs.length >= 1, "bind must report an error");
  assert.equal(r.bound, undefined, "a Bound exists only when there are no errors");
  for (const e of nonEmpty(expect, "expectations")) {
    const hit = errs.filter((d) => d.span.file === e.file && d.doc === e.doc && matches(e.path, d.path) &&
      (Array.isArray(e.slice) ? e.slice.includes(sliceOf(files, d)) : sliceOf(files, d) === e.slice));
    assert.equal(hit.length, 1, `expected exactly one error at ${e.file} ${e.doc} ${String(e.path)} (${JSON.stringify(e.slice)}), found ${hit.length}, among:\n${show(errs)}`);
    const d = hit[0]!;
    assert.equal(d.text, sliceOf(files, d), "the diagnostic's text is the exact source slice");
    for (const m of e.msg ?? []) assert.ok(typeof m === "string" ? core.format(d).includes(m) : m.test(core.format(d)), `message must mention ${String(m)}: ${core.format(d)}`);
  }
  const sorted = [...r.bindDiags].sort(cmp);
  assert.deepEqual(r.bindDiags.map((d) => core.format(d)), sorted.map((d) => core.format(d)), "B04: bind's diagnostics come out sorted");
  const lines = r.bindDiags.map((d) => core.format(d));
  assert.equal(new Set(lines).size, lines.length, "B04: no diagnostic is reported twice");
}
/** A control: it binds, and resolve (if the test glyph exists) gives no name, port or unit diagnostic for it in any master (B03). */
function assertBinds(files: F[]) {
  const r = bindFiles(files);
  assert.deepEqual(errorsOf(r.diags), [], show(errorsOf(r.diags)));
  assert.ok(r.bound, "a Bound exists");
  if (files.some((f) => f.path === "glyphs/zt.yaml")) for (const m of MASTERS) {
    const out = core.resolveGlyph(r.bound, "zt", m);
    assert.deepEqual(errorsOf(out.diagnostics), [], `B03: resolve of zt/${m}: ${show(out.diagnostics)}`);
  }
}

// ================================================================ the whole sample
test("M2a: the real sample, bound as a Font and by bindAll, still has zero errors once everything is typed (B03)", () => {
  const r = bindFiles(SAMPLE);
  assert.deepEqual(errorsOf(r.diags), [], show(errorsOf(r.diags)));
  assert.ok(r.bound);
  const l = core.load(SAMPLE, SCHEMA);
  const all = core.bindAll(l.project!);
  assert.deepEqual(errorsOf(all.diagnostics), [], show(errorsOf(all.diagnostics)));
  assert.ok(nonEmpty(all.results, "bindAll results").every((x) => x.bound), "every Font binds");
});
const PARTS = SAMPLE.filter((f) => f.path.startsWith("parts/")).flatMap((f) =>
  parseAllDocuments(f.text).map((d) => ({ file: f.path, name: (d.toJS() as any).metadata.name as string })));
test("M2a section 2: the sample has the 24 Parts this file tests (so no Part is skipped), and the mutation table below names every one", () => {
  assert.equal(PARTS.length, 24);
  assert.equal(new Set(PARTS.map((p) => p.name)).size, 24);
});

// ================================================================ every Part is typed in Part scope, used or not (section 2, B03)
// One ill-typed expression per Part, edited into a copy of the sample. A glyph that uses none of the unused ones does not exist: only Part scope can catch them.
interface PartMut { part: string; file: string; from: string; to: string; path: string; slice: string; used: boolean }
const PART_MUTS: PartMut[] = [
  { part: "stem", used: true, file: "parts/parts.yaml", from: "from: [weight / 2, 0], to: [weight / 2, height]", to: "from: [0.5, 0], to: [weight / 2, height]", path: "spec.line.from[0]", slice: "0.5" },
  { part: "crossbar", used: true, file: "parts/parts.yaml", from: "to: [length, 0], width: weight, cut: square", to: "to: [length, 0], width: 2, cut: square", path: "spec.line.width", slice: "2" },
  { part: "diagonal", used: true, file: "parts/parts.yaml", from: "foot:   { at: [0, 0], width: weight }", to: "foot:   { at: [0, 0], width: run / rise }", path: "spec.ports.foot.width", slice: "run / rise" },
  { part: "ring", used: true, file: "parts/parts.yaml", from: "side: side, cap: cap, tension: round_tension }", to: "side: side / height, cap: cap, tension: round_tension }", path: "spec.ring.side", slice: "side / height" },
  { part: "shoulder", used: true, file: "parts/parts.yaml", from: "dir: 58, width: branch }", to: "dir: weight, width: branch }", path: "spec.curve.knots[0].dir", slice: "weight" },
  { part: "cup", used: true, file: "parts/parts.yaml", from: "{ name: upper, at: [width, height - cap / 2]", to: "{ name: upper, at: [width, join_thin]", path: "spec.curve.knots[0].at[1]", slice: "join_thin" },
  { part: "spline", used: true, file: "parts/parts.yaml", from: "curve: { knots: knots, tension: round_tension }", to: "curve: { knots: knots, tension: -0.2 }", path: "spec.curve.tension", slice: "-0.2" },
  { part: "terminal", used: false, file: "parts/parts.yaml", from: "[reach - shear * weight, weight / 2]", to: "[reach - shear, weight / 2]", path: "spec.shape.points[2][0]", slice: "reach - shear" },
  { part: "serif", used: false, file: "parts/ends.yaml", from: "- [seat / 2 + reach, thickness - taper]", to: "- [seat / 2 + reach, thickness - 0.1]", path: "spec.shape.points[2][1]", slice: "thickness - 0.1" },
  { part: "finial", used: false, file: "parts/ends.yaml", from: "dir: turn, width: taper * weight }", to: "dir: turn, width: taper }", path: "spec.curve.knots[1].width", slice: "taper" },
  { part: "ear", used: false, file: "parts/ends.yaml", from: "{ name: root, at: [0, 0], dir: 90, width: weight }", to: "{ name: root, at: [0, 0], dir: reach, width: weight }", path: "spec.curve.knots[0].dir", slice: "reach" },
  { part: "spur", used: false, file: "parts/ends.yaml", from: "- [reach, hook]", to: "- [reach, hook / reach]", path: "spec.shape.points[1][1]", slice: "hook / reach" },
  { part: "tail", used: false, file: "parts/ends.yaml", from: "at: [0.25 * sweep, 0 - 0.75 * drop]", to: "at: [0.25 * sweep, 0 - drop * drop]", path: "spec.curve.knots[1].at[1]", slice: "0 - drop * drop" },
  { part: "tittle", used: false, file: "parts/ends.yaml", from: "- [size, round * size / 2]", to: "- [size, round / 2]", path: "spec.shape.points[2][1]", slice: "round / 2" },
  { part: "ascender", used: false, file: "parts/strokes.yaml", from: "to: [weight / 2, height], width: weight, cut: flat }", to: "to: [weight / 2, height], width: 0.1, cut: flat }", path: "spec.line.width", slice: "0.1" },
  { part: "descender", used: false, file: "parts/strokes.yaml", from: "bottom_left:  { at: [0, depth] }", to: "bottom_left:  { at: [0, depth / height] }", path: "spec.ports.bottom_left.at[1]", slice: "depth / height" },
  { part: "arm", used: false, file: "parts/strokes.yaml", from: 'root: { at: [0, 0], width: weight, dir: "atan2(rise, run)" }', to: 'root: { at: [0, 0], width: rise / run, dir: "atan2(rise, run)" }', path: "spec.ports.root.width", slice: "rise / run" },
  { part: "leg", used: false, file: "parts/strokes.yaml", from: 'tip:  { at: [run, 0 - drop], width: weight, dir: "atan2(0 - drop, run)" }', to: "tip:  { at: [run, 0 - drop], width: weight, dir: drop }", path: "spec.ports.tip.dir", slice: "drop" },
  { part: "spine", used: false, file: "parts/strokes.yaml", from: "{ name: head,  at: [0.88 * width, 0.77 * height], dir: 118, width: cap }", to: "{ name: head,  at: [0.88 * width, 0.77 * height], dir: 118, width: 0.2 }", path: "spec.curve.knots[0].width", slice: "0.2" },
  { part: "bowl", used: false, file: "parts/strokes.yaml", from: "{ name: shoulder,    at: [0.6 * width,", to: "{ name: shoulder,    at: [0.6,", path: "spec.curve.knots[1].at[0]", slice: "0.6" },
  { part: "link", used: false, file: "parts/strokes.yaml", from: "{ name: end, at: [run, 0 - drop], dir: 180, width: weight }", to: "{ name: end, at: [run, 0 - drop / run], dir: 180, width: weight }", path: "spec.curve.knots[1].at[1]", slice: "0 - drop / run" },
  // arc and hook (#45): an angle (a ratio) where a length is needed, and a length where an angle is needed
  { part: "arc", used: false, file: "parts/arcs.yaml", from: "dir: start + sweep + 90 * sweep / abs(sweep), width: weight }", to: "dir: start + sweep + 90 * sweep / abs(sweep), width: sweep }", path: "spec.curve.knots[4].width", slice: "sweep" },
  { part: "hook", used: false, file: "parts/arcs.yaml", from: "{ name: top,  at: [0, 0], dir: 270, width: weight }", to: "{ name: top,  at: [0, 0], dir: weight, width: weight }", path: "spec.curve.knots[0].dir", slice: "weight" },
  { part: "loop", used: false, file: "parts/strokes.yaml", from: "side: side, cap: cap, tension: round_tension }", to: "side: side, cap: hairline / stem, tension: round_tension }", path: "spec.ring.cap", slice: "hairline / stem" },
];
test("M2a section 2: the mutation table covers each of the 24 Parts exactly once", () => {
  assert.deepEqual([...PART_MUTS.map((m) => m.part)].sort(), PARTS.map((p) => p.name).sort());
  assert.ok(PART_MUTS.filter((m) => !m.used).length >= 12, "most of them are Parts no sample glyph uses");
});
for (const m of PART_MUTS)
  test(`M2a section 2 / B03: Part/${m.part} is typed in Part scope${m.used ? "" : " although no glyph uses it"}: ${m.slice} at ${m.path}`, () => {
    const files = edit(SAMPLE, m.file, m.from, m.to);
    assertCaught(files, [E(m.file, `Part/${m.part}`, m.path, m.slice)]);
  });

test("M2a section 2: Part scope uses each master's merged tokens: a token that is a length only in bold breaks the Parts that multiply it, once, and the glyph that needs a ratio", () => {
  // bold turns join_thin (a ratio in base) into a length. shoulder.branch and cup.branch default to join_thin * hairline: length times length.
  const files = edit(zt(["{ id: t, part: terminal, with: { weight: hairline, shear: join_thin } }"]), "flavors/bold.yaml", "join_thin: 0.5", "join_thin: 0.5 * x_height");
  assertCaught(files, [
    E("parts/parts.yaml", "Part/shoulder", "spec.params.branch.default", "join_thin * hairline"),
    E("parts/parts.yaml", "Part/cup", "spec.params.branch.default", "join_thin * hairline"),
    Z("spec.use[0].with.shear", "join_thin", ...LEN_RATIO),
  ]);
  // the same glyph with bold left alone is fine in every master: the problem belongs to the bold stack only
  assertBinds(zt(["{ id: t, part: terminal, with: { weight: hairline, shear: join_thin } }"]));
});

// ================================================================ `with` is typed against the Part's declared param type (section 2)
const ZT_WITH: { name: string; use: string[]; params?: string; expect: Exp[] }[] = [
  { name: "a length param (stem.height) given a ratio literal", use: ["{ id: a, part: stem, with: { height: 0.7 } }"], expect: [Z("spec.use[0].with.height", "0.7", ...LEN_RATIO)] },
  { name: "a length param (stem.weight) given a ratio token", use: ["{ id: a, part: stem, with: { weight: join_thin } }"], expect: [Z("spec.use[0].with.weight", "join_thin", ...LEN_RATIO)] },
  { name: "a ratio param (terminal.shear) given a length", use: ["{ id: a, part: terminal, with: { weight: hairline, shear: stem } }"], expect: [Z("spec.use[0].with.shear", "stem", ...LEN_RATIO)] },
  { name: "an angle param (finial.turn) given a length", use: ["{ id: a, part: finial, with: { turn: stem } }"], expect: [Z("spec.use[0].with.turn", "stem", ...LEN_RATIO)] },
  { name: "a ratio param (finial.taper) given a length expression", use: ["{ id: a, part: finial, with: { taper: stem + hairline } }"], expect: [Z("spec.use[0].with.taper", "stem + hairline", ...LEN_RATIO)] },
  { name: "a length param given a ratio computed from two lengths", use: ["{ id: a, part: stem, with: { height: stem / hairline } }"], expect: [Z("spec.use[0].with.height", "stem / hairline", ...LEN_RATIO)] },
  { name: "a glyph param that is a ratio (any unit is allowed) used where a length is needed", params: "{ aperture: 0.22 }", use: ["{ id: a, part: stem, with: { height: aperture } }"], expect: [Z("spec.use[0].with.height", "aperture", ...LEN_RATIO)] },
  { name: "a knots param given a plain expression, not a knot list", use: ["{ id: a, part: spline, with: { knots: stem } }"], expect: [Z("spec.use[0].with.knots", "stem", /knots/)] },
  { name: "a length param given a knot list", use: ["{ id: a, part: stem, with: { height: [{ at: [0, 0], dir: 0, width: stem }, { at: [stem, 0], dir: 0, width: stem }] } }"],
    expect: [Z("spec.use[0].with.height", "[{ at: [0, 0], dir: 0, width: stem }, { at: [stem, 0], dir: 0, width: stem }]")] },
  { name: "a knot whose at has a ratio y", use: ["{ id: a, part: spline, with: { knots: [{ at: [0, 0.5], dir: 0, width: stem }, { at: [stem, 0], dir: 0, width: stem }] } }"], expect: [Z("spec.use[0].with.knots[0].at[1]", "0.5", ...LEN_RATIO)] },
  { name: "a knot whose at has a ratio x", use: ["{ id: a, part: spline, with: { knots: [{ at: [0, 0], dir: 0, width: stem }, { at: [join_thin, 0], dir: 0, width: stem }] } }"], expect: [Z("spec.use[0].with.knots[1].at[0]", "join_thin", ...LEN_RATIO)] },
  { name: "a knot whose at is wrong in both coordinates: both are reported", use: ["{ id: a, part: spline, with: { knots: [{ at: [0.2, 0.3], dir: 0, width: stem }, { at: [stem, 0], dir: 0, width: stem }] } }"],
    expect: [Z("spec.use[0].with.knots[0].at[0]", "0.2", ...LEN_RATIO), Z("spec.use[0].with.knots[0].at[1]", "0.3", ...LEN_RATIO)] },
  { name: "a knot whose dir is a length", use: ["{ id: a, part: spline, with: { knots: [{ at: [0, 0], dir: stem, width: stem }, { at: [stem, 0], dir: 0, width: stem }] } }"], expect: [Z("spec.use[0].with.knots[0].dir", "stem", ...LEN_RATIO)] },
  { name: "a knot whose width is a ratio", use: ["{ id: a, part: spline, with: { knots: [{ at: [0, 0], dir: 0, width: stem }, { at: [stem, 0], dir: 0, width: 0.5 }] } }"], expect: [Z("spec.use[0].with.knots[1].width", "0.5", ...LEN_RATIO)] },
];
for (const c of ZT_WITH) test(`M2a section 2 (with): ${c.name} is reported at the value`, () => assertCaught(zt(c.use, { params: c.params }), c.expect));

test("M2a section 2 (with): literal 0 adapts to a length, a ratio and an angle param, and proper values bind (controls)", () => {
  assertBinds(zt([
    "{ id: a, part: stem, with: { height: 0, weight: 0 } }",
    "{ id: b, part: terminal, with: { weight: 0, shear: 0, reach: 0 } }",
    "{ id: c, part: terminal, with: { weight: hairline, shear: 0.2 } }",
    "{ id: d, part: finial, with: { turn: 0, taper: 0, weight: 0, reach: 0, lift: 0 } }",
    "{ id: e, part: finial, with: { turn: 40, taper: 0.5, weight: stem, reach: 0.2 * x_height } }",
    "{ id: f, part: crossbar, with: { length: 0 } }",
    "{ id: g, part: stem, with: { height: 0.5 * x_height, weight: stem / 2 } }",
  ]));
});
test("M2a section 2 (with): a knots param takes a knot list with length-pair at, ratio dir and length width, including literal 0 (control)", () => {
  assertBinds(zt(["{ id: a, part: spline, with: { knots: [{ name: p, at: [0, 0], dir: 90, width: stem }, { name: q, at: [stem, x_height], dir: 90 / 2, width: 0 }, { at: [2 * stem, 0], dir: 0, width: hairline }] } }"]));
});
test("M2a section 2: glyph params may be any unit, so a ratio param binds where a ratio is needed, and a length param where a length is (control; e.glyph's aperture is a ratio)", () => {
  assertBinds(zt(["{ id: a, part: terminal, with: { weight: w, shear: k } }", "{ id: b, part: stem, with: { height: h } }"], { params: "{ k: 0.22, w: 2 * stem, h: w / k, r: stem / hairline }" }));
  // and the sample's own e.yaml, whose aperture is a ratio, still binds in every master
  const e = SAMPLE.find((f) => f.path === "glyphs/e.yaml")!;
  assert.match(e.text, /aperture: 0\.22/);
  assertBinds(SAMPLE);
});

// ================================================================ `at`, `anchors`, `advance` are lengths (section 2)
const AT: { name: string; use: string[]; params?: string; anchors?: string; expect: Exp[] }[] = [
  { name: "at x a ratio literal", use: ["{ id: a, part: stem, at: [0.5, 0] }"], expect: [Z("spec.use[0].at[0]", "0.5", ...LEN_RATIO)] },
  { name: "at y a ratio token", use: ["{ id: a, part: stem, at: [0, join_thin] }"], expect: [Z("spec.use[0].at[1]", "join_thin", ...LEN_RATIO)] },
  { name: "at wrong in both coordinates", use: ["{ id: a, part: stem, at: [0.25, join_thin] }"], expect: [Z("spec.use[0].at[0]", "0.25"), Z("spec.use[0].at[1]", "join_thin")] },
  { name: "at x a port's dir (a ratio)", use: ["{ id: a, part: crossbar }", "{ id: b, part: stem, at: [a.end.dir, 0] }"], expect: [Z("spec.use[1].at[0]", "a.end.dir", ...LEN_RATIO)] },
  { name: "an anchor whose y is a ratio", params: "{ width: x_height }", anchors: "{ top: [width / 2, 0.5] }", use: ["{ id: a, part: stem }"], expect: [Z("spec.anchors.top[1]", "0.5", ...LEN_RATIO)] },
  { name: "an anchor whose x is a ratio token", anchors: "{ top: [join_thin, x_height] }", use: ["{ id: a, part: stem }"], expect: [Z("spec.anchors.top[0]", "join_thin", ...LEN_RATIO)] },
];
for (const c of AT) test(`M2a section 2 (at, anchors): ${c.name} is reported at the value`, () => assertCaught(zt(c.use, { params: c.params, anchors: c.anchors }), c.expect));

test("M2a section 2 (at, anchors): lengths, literal 0 and port coordinates bind (control)", () => {
  assertBinds(zt(["{ id: a, part: stem, at: [stem, 0] }", "{ id: b, part: stem, at: [a.top_right.x + stem, a.top_right.y - x_height] }", "{ id: c, part: stem, at: [0, 0] }"],
    { params: "{ width: x_height }", anchors: "{ top: [width / 2, x_height], base: [0, 0] }" }));
});
test("M2a section 2 (advance): advance must be a length: a ratio literal, a ratio token, and a ratio expression are errors at the value", () => {
  for (const [to, slice] of [["0.5", "0.5"], ["600", "600"], ["join_thin", "join_thin"], ["stem / hairline", "stem / hairline"]] as const)
    assertCaught(edit(SAMPLE, "glyphs/space.yaml", "advance: 0.5 * x_height", `advance: ${to}`), [E("glyphs/space.yaml", "Glyph/space", "spec.advance", slice, ...LEN_RATIO)]);
  // a length and a literal 0 are fine
  for (const ok of ["0.5 * x_height", "0", "upm / 2", "stem + hairline"]) assertBinds(edit(SAMPLE, "glyphs/space.yaml", "advance: 0.5 * x_height", `advance: ${ok}`));
});

// ================================================================ port references (section 2, 3.2)
const ZL = part("zl", "  params:\n    len: { type: length, default: x_height }\n  line: { from: [0, 0], to: [len, 0], width: stem, cut: square }\n  ports:\n    start: { at: [0, 0] }\n");
const PORTS: { name: string; use: string[]; extra?: F[]; expect: Exp[] }[] = [
  { name: "an unknown instance", use: ["{ id: a, part: stem, at: [ghost.base_left.x, 0] }"], expect: [Z("spec.use[0].at[0]", "ghost.base_left.x", /ghost/)] },
  { name: "an instance defined later, in a with value", use: ["{ id: a, part: stem, with: { height: b.top_left.y } }", "{ id: b, part: stem }"], expect: [Z("spec.use[0].with.height", "b.top_left.y", /\bb\b/)] },
  { name: "an unknown port on a Part", use: ["{ id: a, part: stem }", "{ id: b, part: stem, at: [a.top_middle.x, 0] }"], expect: [Z("spec.use[1].at[0]", "a.top_middle.x", /top_middle/)] },
  { name: "an unknown field on a port", use: ["{ id: a, part: stem }", "{ id: b, part: stem, at: [a.top_left.angle, 0] }"], expect: [Z("spec.use[1].at[0]", "a.top_left.angle", /angle/)] },
  { name: ".dir on a port that has no dir (stem.base_left)", use: ["{ id: a, part: stem }", "{ id: t, part: terminal, with: { weight: hairline, shear: a.base_left.dir } }"], expect: [Z("spec.use[1].with.shear", "a.base_left.dir", /dir/)] },
  { name: ".width on a port that has no width (stem.base_left)", use: ["{ id: a, part: stem }", "{ id: b, part: stem, with: { weight: a.base_left.width } }"], expect: [Z("spec.use[1].with.weight", "a.base_left.width", /width/)] },
  { name: ".dir on a declared port with no dir (spur-like: serif.tip_left)", use: ["{ id: a, part: serif }", "{ id: t, part: terminal, with: { weight: hairline, shear: a.tip_left.dir } }"], expect: [Z("spec.use[1].with.shear", "a.tip_left.dir", /dir/)] },
  { name: ".width on a port that has no width (serif.seat_left has dir only)", use: ["{ id: a, part: serif }", "{ id: b, part: stem, with: { weight: a.seat_left.width } }"], expect: [Z("spec.use[1].with.weight", "a.seat_left.width", /width/)] },
  { name: "a ring has no automatic start port", use: ["{ id: r, part: ring, with: { width: x_height } }", "{ id: b, part: stem, at: [r.start.x, 0] }"], expect: [Z("spec.use[1].at[0]", "r.start.x", /start/)] },
  { name: "a shape has no automatic end port", use: ["{ id: t, part: terminal, with: { weight: hairline } }", "{ id: b, part: stem, at: [t.end.x, 0] }"], expect: [Z("spec.use[1].at[0]", "t.end.x", /end/)] },
  { name: "a declared port replaces the automatic one entirely: zl.start declares no dir", extra: [ZL], use: ["{ id: u, part: zl }", "{ id: t, part: terminal, with: { weight: hairline, shear: u.start.dir } }"], expect: [Z("spec.use[1].with.shear", "u.start.dir", /dir/)] },
  { name: "a declared port replaces the automatic one entirely: zl.start declares no width", extra: [ZL], use: ["{ id: u, part: zl }", "{ id: b, part: stem, with: { weight: u.start.width } }"], expect: [Z("spec.use[1].with.weight", "u.start.width", /width/)] },
  { name: "a port field is typed: .dir (a ratio) where a length is needed", use: ["{ id: a, part: crossbar }", "{ id: b, part: stem, with: { weight: a.end.dir } }"], expect: [Z("spec.use[1].with.weight", "a.end.dir", ...LEN_RATIO)] },
  { name: "a port field is typed: .x (a length) where a ratio is needed", use: ["{ id: a, part: crossbar }", "{ id: t, part: terminal, with: { weight: hairline, shear: a.end.x } }"], expect: [Z("spec.use[1].with.shear", "a.end.x", ...LEN_RATIO)] },
];
for (const c of PORTS.filter((x) => x.expect.length)) test(`M2a section 2 (ports): ${c.name} is reported at the reference`, () => assertCaught(zt(c.use, { extra: c.extra }), c.expect));

test("M2a section 3.2 (ports): automatic ports bind: a line has start and end with dir and width; a curve has start, end and one per named knot, each with dir and width; declared ports still work (control)", () => {
  assertBinds(zt([
    "{ id: a, part: stem }",
    "{ id: b, part: stem, at: [a.end.x, a.end.y], with: { weight: a.start.width } }",
    "{ id: c, part: terminal, with: { weight: a.end.width, shear: a.start.dir } }",
    "{ id: d, part: shoulder, with: { span: x_height } }",
    "{ id: e, part: terminal, with: { weight: d.crown.width, shear: d.crown.dir }, at: [d.foot.x, d.spring.y] }",
    "{ id: f, part: terminal, with: { weight: d.start.width, shear: d.end.dir }, at: [d.end.x, d.end.y] }",
    "{ id: g, part: cup, with: { width: x_height } }",
    "{ id: h, part: terminal, with: { weight: g.shelf.width, shear: g.lower.dir }, at: [g.upper.x, g.base.y] }",
    "{ id: i, part: crossbar }",
    "{ id: j, part: terminal, with: { weight: i.start.width, shear: i.end.dir }, at: [i.start.x, i.end.y] }",
  ]));
});
test("M2a section 3.2 (ports): the start and end of a curve exist on a spline too, whatever its knots are called (control)", () => {
  assertBinds(zt(["{ id: a, part: spline, with: { knots: [{ at: [0, 0], dir: 90, width: stem }, { at: [stem, x_height], dir: 90, width: stem }] } }", "{ id: b, part: stem, at: [a.end.x, a.start.y] }"]));
});
test("M2a section 3.2 (ports): a declared port with a dir and a width still gives both (control)", () => {
  assertBinds(zt(["{ id: a, part: terminal, with: { weight: hairline } }", "{ id: b, part: terminal, with: { weight: a.root.width, shear: a.root.dir } }"]));
});

// ---- a swapped part (flavor `parts:` role swap) must have the port on every possible target
const RING_TAIL = "  params:\n    width: { type: length }\n    height: { type: length, default: x_height }\n    side: { type: length, default: stem }\n    cap: { type: length, default: hairline }\n  ring: { width: width, height: height, side: side, cap: cap }\n";
const RING2 = part("ring2", RING_TAIL + "  ports:\n    left: { at: [0, height / 2] }\n"); // only `left`
const RING3 = part("ring3", RING_TAIL + "  ports:\n    left: { at: [0, height / 2] }\n    right: { at: [width, height / 2] }\n    top: { at: [width / 2, height] }\n    bottom: { at: [width / 2, 0] }\n");
const swapRing = (to: string) => styleFlavor("extra", `  parts: { ring: ${to} }\n`);
test("M2a section 2 (swap): a port reference to a port the swapped-in Part lacks is an error at the reference, though the original Part has it", () => {
  const use = ["{ id: r, part: ring, with: { width: x_height } }", "{ id: b, part: stem, at: [r.top.x, r.top.y] }"];
  // control: with no swap, ring.top exists
  assertBinds(zt(use));
  const files = withLayer(zt(use, { extra: [RING2, swapRing("ring2")] }), "extra");
  assertCaught(files, [Z("spec.use[1].at[0]", "r.top.x", /top/), Z("spec.use[1].at[1]", "r.top.y", /top/)]);
});
test("M2a section 2 (swap): a port that exists on the swapped-in Part binds (control)", () => {
  assertBinds(withLayer(zt(["{ id: r, part: ring, with: { width: x_height } }", "{ id: b, part: stem, at: [r.right.x, r.top.y] }"], { extra: [RING3, swapRing("ring3")] }), "extra"));
  assertBinds(withLayer(zt(["{ id: r, part: ring, with: { width: x_height } }", "{ id: b, part: stem, at: [r.left.x, r.left.y] }"], { extra: [RING2, swapRing("ring2")] }), "extra"));
});
// ================================================================ join: smooth (section 2, B06)
const SMOOTH: { name: string; use: string[]; expect: Exp[] }[] = [
  { name: "join: smooth with no attach and an at", use: ["{ id: a, part: crossbar }", "{ id: t, part: terminal, with: { weight: hairline }, at: [0, 0], join: smooth }"], expect: [Z("spec.use[1].join", "smooth")] },
  { name: "join: smooth with neither at nor attach", use: ["{ id: a, part: crossbar }", "{ id: t, part: terminal, with: { weight: hairline }, join: smooth }"], expect: [Z("spec.use[1].join", "smooth")] },
  { name: "join: smooth with two attaches", use: ["{ id: a, part: crossbar }", "{ id: b, part: crossbar, at: [0, stem] }", "{ id: c, part: crossbar, attach: { start: a.end, end: b.start }, join: smooth }"], expect: [Z("spec.use[2].join", "smooth")] },
  { name: "join: smooth, one attach, own port has no dir (stem.base_left onto crossbar.end)", use: ["{ id: a, part: crossbar }", "{ id: s, part: stem, attach: { base_left: a.end }, join: smooth }"], expect: [{ file: "glyphs/zt.yaml", doc: "Glyph/zt", path: /^spec\.use\[1\]\.(join|attach)/, slice: ["smooth", "a.end"], msg: [/dir/] }] },
  { name: "join: smooth, one attach, target port has no dir (stem.top_right)", use: ["{ id: s, part: stem }", "{ id: t, part: terminal, with: { weight: hairline }, attach: { root: s.top_right }, join: smooth }"], expect: [{ file: "glyphs/zt.yaml", doc: "Glyph/zt", path: /^spec\.use\[1\]\.(join|attach)/, slice: ["smooth", "s.top_right"], msg: [/dir/] }] },
  { name: "join: smooth, one attach, a declared port that replaced the automatic one and has no dir (zl.start)", use: ["{ id: u, part: zl }", "{ id: v, part: zl, attach: { end: u.start }, join: smooth }"], expect: [{ file: "glyphs/zt.yaml", doc: "Glyph/zt", path: /^spec\.use\[1\]\.(join|attach)/, slice: ["smooth", "u.start"], msg: [/dir/] }] },
];
for (const c of SMOOTH) test(`M2a section 2 (join) / B06: ${c.name} is an error`, () => assertCaught(zt(c.use, { extra: [ZL] }), c.expect));

test("M2a section 2 (join) / B06: smooth with one attach binds when both ports have a dir, declared or automatic; butt needs none; two attaches bind without smooth (controls)", () => {
  assertBinds(zt([
    "{ id: a, part: crossbar }",
    "{ id: t, part: terminal, with: { weight: hairline }, attach: { root: a.end }, join: smooth }",
    "{ id: s, part: stem }",
    "{ id: s2, part: stem, attach: { start: s.end }, join: smooth }",
    "{ id: b, part: stem, at: [3 * stem, 0] }",
    "{ id: c, part: stem, attach: { base_left: b.base_right } }",
    "{ id: x1, part: crossbar, at: [0, 2 * stem] }",
    "{ id: x2, part: crossbar, attach: { start: x1.end, end: b.top_left }, join: butt }",
    "{ id: x3, part: crossbar, attach: { start: x1.start, end: b.top_right } }",
  ]));
});

// ================================================================ tension, widths, rings (section 2)
test("M2a section 2 (tension): a tension below 0 is an error on a ring too; 0, a positive value, and an omitted tension (0.55) bind (controls)", () => {
  const ringPart = (tension: string) => part("zr", `  params:\n    width: { type: length }\n  ring: { width: width, height: x_height, side: stem, cap: hairline${tension} }\n`);
  assertCaught([...SAMPLE, ringPart(", tension: -0.1")], [E("parts/zr.yaml", "Part/zr", "spec.ring.tension", "-0.1")]);
  for (const t of ["", ", tension: 0", ", tension: 0.55", ", tension: round_tension"]) assertBinds([...SAMPLE, ringPart(t)]);
  const curvePart = (tension: string) => part("zc", `  params:\n    knots: { type: knots }\n  curve: { knots: knots${tension} }\n`);
  assertCaught([...SAMPLE, curvePart(", tension: -1")], [E("parts/zc.yaml", "Part/zc", "spec.curve.tension", "-1")]);
  for (const t of ["", ", tension: 0", ", tension: 0.55"]) assertBinds([...SAMPLE, curvePart(t)]);
});
test("M2a section 2 (width): a literal 0 width is not an error at bind (control; negative widths are place's job)", () => {
  assertBinds(edit(SAMPLE, "parts/parts.yaml", "dir: 58, width: branch }", "dir: 58, width: 0 }"));
});
test("M2a section 2 (ring): a ring whose side * 2 >= width, with both literal, is an error (value-dependent cases are place's job, not tested here)", () => {
  // Only a literal 0 can be a length, so the only fully literal case is width 0 with side 0 (0 * 2 >= 0). See the report: contract wording "literal".
  const ringPart = (body: string) => part("zr", `  params: {}\n  ring: { ${body} }\n`);
  assertCaught([...SAMPLE, ringPart("width: 0, height: x_height, side: 0, cap: hairline")], [E("parts/zr.yaml", "Part/zr", /^spec\.ring(\.(width|side))?$/, "0")]);
  assertCaught([...SAMPLE, ringPart("width: x_height, height: 0, side: stem, cap: 0")], [E("parts/zr.yaml", "Part/zr", /^spec\.ring(\.(height|cap))?$/, "0")]);
});
test("M2a section 2 (ring): a ring that depends on values is not a bind error: place decides (control)", () => {
  const ringPart = (body: string) => part("zr", `  params:\n    width: { type: length }\n  ring: { ${body} }\n`);
  assertBinds([...SAMPLE, ringPart("width: width, height: x_height, side: 0, cap: hairline")]);
  assertBinds([...SAMPLE, ringPart("width: width, height: x_height, side: width, cap: x_height")]);
  assertBinds([...SAMPLE, ringPart("width: 0, height: x_height, side: stem, cap: hairline")]);
});

// ================================================================ laws, sorting, de-duplication, format
test("B03: no bound control ever gets a name, port or unit diagnostic from resolve, in any master (the controls above, run through one glyph)", () => {
  assertBinds(zt(["{ id: a, part: stem }", "{ id: b, part: stem, at: [a.top_right.x, 0] }", "{ id: c, part: terminal, with: { weight: b.start.width, shear: 0 } }"]));
});
test("B04: an error that every glyph and master sees is reported once, in sorted order, and the same input gives byte-identical diagnostics", () => {
  // H uses stem twice and a crossbar; the Part is broken, so every glyph that uses it and every master sees the same problem
  const files = edit(SAMPLE, "parts/parts.yaml", "from: [weight / 2, 0], to: [weight / 2, height]", "from: [0.5, 0], to: [weight / 2, height]");
  const a = bindFiles(files), b = bindFiles(files);
  const here = errorsOf(a.diags).filter((d) => d.doc === "Part/stem" && d.path === "spec.line.from[0]");
  assert.equal(here.length, 1, show(errorsOf(a.diags)));
  assert.equal(a.diags.map((d) => core.format(d)).join("\n"), b.diags.map((d) => core.format(d)).join("\n"));
  assert.deepEqual(a.bindDiags.map((d) => core.format(d)), [...a.bindDiags].sort(cmp).map((d) => core.format(d)));
});
test("B04: several typing errors in several files come out sorted by file, line, column, message", () => {
  let files = zt(["{ id: a, part: stem, with: { height: 0.7 }, at: [0.5, join_thin] }", "{ id: b, part: stem, with: { weight: join_thin } }"], { anchors: "{ top: [0.5, 0.5] }" });
  files = edit(files, "glyphs/space.yaml", "advance: 0.5 * x_height", "advance: 0.5");
  files = edit(files, "parts/ends.yaml", "- [reach, hook]", "- [reach, hook / reach]");
  const r = bindFiles(files);
  const errs = errorsOf(r.bindDiags);
  assert.ok(errs.length >= 8, show(errs));
  assert.deepEqual(r.bindDiags.map((d) => core.format(d)), [...r.bindDiags].sort(cmp).map((d) => core.format(d)));
  assert.equal(new Set(r.bindDiags.map((d) => core.format(d))).size, r.bindDiags.length);
  assert.ok(new Set(errs.map((d) => d.span.file)).size >= 3, "errors from at least three files");
});
test("section 10: a typing error is formatted as file:line:col: error: Kind/name path (value): reason", () => {
  const files = zt(["{ id: a, part: stem, with: { height: 0.7 } }"]);
  const d = errorsOf(bindFiles(files).diags).find((x) => x.doc === "Glyph/zt" && x.path === "spec.use[0].with.height");
  assert.ok(d, "the error exists");
  const line = core.format(d);
  assert.ok(line.startsWith(`glyphs/zt.yaml:${d.span.line}:${d.span.col}: error: Glyph/zt spec.use[0].with.height (0.7): `), line);
  assert.equal(sliceOf(files, d), "0.7");
});
