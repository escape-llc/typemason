// Independent tests for issue #83 (font-wide diagnostics): the contract is the first comment on issue #83 and SPEC.md section 8.1.
// Written without reading the implementation (inspectFont did not exist). Expected values are worked out by hand; the diagnostics are
// compared with what the pipeline stages place -> expand -> space report themselves (called here directly).
//
// API as the tests expect it (the contract; choices it leaves open are listed in the author's report):
//   inspectFont(bound, fontName) -> { glyphs: [{ glyph, unicodes, masters: [{ master, status, diagnostics }], status }],
//                                     summary: { glyphs, built, error, errors, warnings }, diagnostics }
//   unicodes are the strings as written in the glyph YAML ("U+0041"); `diagnostics` are the font-level ones.
//   summary.built / summary.error count glyphs; summary.errors / summary.warnings count diagnostics over every glyph and master entry.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";
import { inspectFont, listCodepoints } from "./inspect.ts";

interface Diag { severity: "error" | "warning"; message: string; doc: string; path: string; text: string; span: unknown }
interface MasterEntry { master: string; status: string; diagnostics: Diag[] }
interface GlyphEntry { glyph: string; unicodes: string[]; masters: MasterEntry[]; status: string }
interface Summary { glyphs: number; built: number; error: number; errors: number; warnings: number }
interface FontInspected { glyphs: GlyphEntry[]; summary: Summary; diagnostics: Diag[] }
interface CodepointEntry { codepoint: number; glyph: string; status: string }
interface F { path: string; text: string }
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  buildFont(bound: object): unknown;
  place(bound: object, glyph: string, master: string): { skeleton?: unknown; diagnostics: Diag[] };
  expand(skeleton: unknown): { outline?: unknown; diagnostics: Diag[] };
  space(bound: object, outline: unknown): { spaced?: unknown; diagnostics: Diag[] };
  format(d: Diag): string;
}
const core = raw as unknown as Core;
const inspectF = inspectFont as unknown as (b: object, font: string) => FontInspected;
const listCps = listCodepoints as unknown as (b: object, font: string) => CodepointEntry[];

// ---------------------------------------------------------------- helpers (as in inspect.test.ts)
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FONT = "first-slice";
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];
const SAMPLE_GLYPHS = [".notdef", "space", "H", "O", "a", "e", "n", "o", "s", "v"];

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
const show = (ds: Diag[]) => ds.map((d) => core.format(d as never)).join("\n");
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const part = (name: string, body: string): F => ({ path: `parts/${name}.yaml`, text: hdr("Part", name) + (body.includes("  params:") ? "" : "  params: {}\n") + body });

const LN_PARAMS = "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n    w: { type: length, default: 2 * u }\n";
const TEST_PARTS: F[] = [
  { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
  part("ln", LN_PARAMS + "  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n"),
  // A clockwise triangle: an error at expand (SPEC 6: shape points must run counterclockwise).
  part("cwsh", "  shape: { points: [[0, 0], [0, 10 * u], [10 * u, 0]] }\n"),
  // A triangle whose third point is (0, zk * u): counterclockwise for zk = 10, clockwise (an error) for zk = -10.
  part("mix", "  shape: { points: [[0, 0], [10 * u, 0], [0, zk * u]] }\n"),
  // Tuning flavors: zt gives the token zk = 10 to every master; zb is on the bold master only and turns it into -10.
  { path: "flavors/zt.yaml", text: hdr("Flavor", "zt") + "  type: Tuning\n  tokens:\n    zk: 10\n" },
  { path: "flavors/zb.yaml", text: hdr("Flavor", "zb") + "  type: Tuning\n  tokens:\n    zk: 0 - 10\n" },
];
const STEM = "{ id: s, part: ln, with: { dy: 50 * u } }";
const glyph = (name: string, unicodes: string[], use: string[]): F => ({
  path: `glyphs/${name}.yaml`,
  text: hdr("Glyph", name) + (unicodes.length ? `  unicodes: [${unicodes.join(", ")}]\n` : "") +
    "  use:\n" + use.map((u) => `    - ${u}\n`).join("") + "  spacing: { left: straight, right: straight }\n",
});

// Font glyph order: the ten sample glyphs, then (appended) ga, xa, mb, gb, xb.
//   ga  U+0041            good (one stem)                                   -> built in all four masters
//   xa  U+0042            one clockwise triangle                            -> 1 error in each of the four masters
//   mb  U+0044            part mix: fine except in `bold` (zk = -10 there) -> 1 error in bold only
//   gb  U+0062 U+0063     good, two unicodes                                -> built
//   xb  (no unicodes)     a good stem and a clockwise triangle              -> 1 error in each master
const EXTRA = ["ga", "xa", "mb", "gb", "xb"];
function files(): F[] {
  let f: F[] = [...SAMPLE, ...TEST_PARTS,
    glyph("ga", ["U+0041"], [STEM]),
    glyph("xa", ["U+0042"], ["{ id: bad, part: cwsh }"]),
    glyph("mb", ["U+0044"], ["{ id: m, part: mix }"]),
    glyph("gb", ["U+0062", "U+0063"], [STEM]),
    glyph("xb", [], [STEM, "{ id: bad, part: cwsh }"])];
  f = edit(f, "fonts/first-slice.yaml", "glyphs: [.notdef, space, H, O, a, e, n, o, s, v]", `glyphs: [${[...SAMPLE_GLYPHS, ...EXTRA].join(", ")}]`);
  f = edit(f, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, pl, zt]");
  f = edit(f, "fonts/first-slice.yaml", "layers: [bold] }", "layers: [bold, zb] }");
  return f;
}
function bound(fs: F[]): object {
  const l = core.load(fs, SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  const b = core.bind(l.project, FONT);
  assert.deepEqual(errorsOf([...l.diagnostics, ...b.diagnostics]), [], `must bind:\n${show(b.diagnostics)}`);
  assert.ok(b.bound, "a Bound exists");
  return b.bound!;
}
const gentry = (r: FontInspected, name: string): GlyphEntry => {
  const g = r.glyphs.find((x) => x.glyph === name);
  assert.ok(g, `no glyph "${name}" (has ${r.glyphs.map((x) => x.glyph).join(", ")})`);
  return g!;
};
const mentry = (g: GlyphEntry, master: string): MasterEntry => {
  const m = g.masters.find((x) => x.master === master);
  assert.ok(m, `${g.glyph}: no master "${master}"`);
  return m!;
};
/** What the pipeline stages report for one glyph and master, in pipeline order (place, then expand, then space). */
function reference(b: object, name: string, master: string): Diag[] {
  const p = core.place(b, name, master);
  const out: Diag[] = [...p.diagnostics];
  if (p.skeleton) {
    const e = core.expand(p.skeleton);
    out.push(...e.diagnostics);
    if (e.outline) out.push(...core.space(b, e.outline).diagnostics);
  }
  return out;
}

const B = bound(files());
const R = inspectF(B, FONT);

// ================================================================ order
test("inspectFont order: every glyph the Font lists, in the Font's order", () => {
  assert.deepEqual(R.glyphs.map((g) => g.glyph), [...SAMPLE_GLYPHS, ...EXTRA]);
});
test("inspectFont order: every glyph carries every master, in the Font's master order", () => {
  for (const g of R.glyphs) assert.deepEqual(g.masters.map((m) => m.master), MASTERS, `${g.glyph}: masters`);
});

// ================================================================ unicodes
test("inspectFont unicodes: each glyph lists its unicodes as written (two for gb and for space, none for .notdef and xb)", () => {
  assert.deepEqual(gentry(R, "ga").unicodes, ["U+0041"]);
  assert.deepEqual(gentry(R, "xa").unicodes, ["U+0042"]);
  assert.deepEqual(gentry(R, "mb").unicodes, ["U+0044"]);
  assert.deepEqual(gentry(R, "gb").unicodes, ["U+0062", "U+0063"]);
  assert.deepEqual(gentry(R, "xb").unicodes, []);
  assert.deepEqual(gentry(R, ".notdef").unicodes, []);
  assert.deepEqual(gentry(R, "space").unicodes, ["U+0020", "U+00A0"]);
  assert.deepEqual(gentry(R, "a").unicodes, ["U+0061"]);
});

// ================================================================ status
test("inspectFont status: good glyphs are built in every master and as a whole", () => {
  for (const n of [...SAMPLE_GLYPHS, "ga", "gb"]) {
    const g = gentry(R, n);
    assert.equal(g.status, "built", `${n}: glyph status`);
    for (const m of g.masters) {
      assert.equal(m.status, "built", `${n}/${m.master}: master status`);
      assert.deepEqual(m.diagnostics, [], `${n}/${m.master}: no diagnostics`);
    }
  }
});
test("inspectFont status: xa and xb (a clockwise triangle) are error in every master, with exactly one error diagnostic each", () => {
  for (const n of ["xa", "xb"]) {
    const g = gentry(R, n);
    assert.equal(g.status, "error", `${n}: glyph status`);
    for (const m of g.masters) {
      assert.equal(m.status, "error", `${n}/${m.master}`);
      assert.equal(errorsOf(m.diagnostics).length, 1, `${n}/${m.master}: one error (${show(m.diagnostics)})`);
    }
  }
});
test("inspectFont status: mb is an error in bold only (token zk = -10 there); the glyph is error, the other three masters built", () => {
  const g = gentry(R, "mb");
  assert.equal(g.status, "error");
  assert.deepEqual(g.masters.map((m) => m.status), ["built", "error", "built", "built"]);
  assert.deepEqual(mentry(g, "regular").diagnostics, []);
  assert.equal(errorsOf(mentry(g, "bold").diagnostics).length, 1);
  assert.deepEqual(mentry(g, "condensed").diagnostics, []);
  assert.deepEqual(mentry(g, "bold-condensed").diagnostics, []);
});

// ================================================================ summary, by hand
// 15 glyphs: 10 sample + ga + xa + mb + gb + xb. Error glyphs: xa, mb, xb = 3, so built = 12.
// Error diagnostics: xa 4 masters x 1, xb 4 x 1, mb 1 (bold) = 9. No warnings anywhere.
test("inspectFont summary: counts by hand (15 glyphs, 12 built, 3 error, 9 errors, 0 warnings)", () => {
  assert.deepEqual(R.summary, { glyphs: 15, built: 12, error: 3, errors: 9, warnings: 0 });
});
test("inspectFont summary: the sample Font alone is 10 glyphs, all built, no diagnostics", () => {
  const r = inspectF(bound(SAMPLE), FONT);
  assert.equal(r.glyphs.length, 10);
  assert.deepEqual(r.summary, { glyphs: 10, built: 10, error: 0, errors: 0, warnings: 0 });
  assert.deepEqual(r.diagnostics, []);
});
test("inspectFont summary: errors and warnings equal the severities counted over every glyph and master entry", () => {
  let e = 0, w = 0;
  for (const g of R.glyphs) for (const m of g.masters) for (const d of m.diagnostics) d.severity === "error" ? e++ : w++;
  assert.equal(R.summary.errors, e);
  assert.equal(R.summary.warnings, w);
  assert.equal(R.summary.built + R.summary.error, R.summary.glyphs);
  assert.equal(R.summary.error, R.glyphs.filter((g) => g.status === "error").length);
});

// ================================================================ diagnostics are exactly the stages' own
test("inspectFont diagnostics: for every glyph and master they equal what place, expand and space report (same messages, same order)", () => {
  let nonEmptyCount = 0;
  for (const g of R.glyphs) for (const m of g.masters) {
    const want = reference(B, g.glyph, m.master);
    assert.deepEqual(m.diagnostics.map((d) => core.format(d as never)), want.map((d) => core.format(d as never)), `${g.glyph}/${m.master}: formatted`);
    assert.deepEqual(m.diagnostics, want, `${g.glyph}/${m.master}: diagnostics`);
    if (want.length) nonEmptyCount++;
  }
  assert.equal(nonEmptyCount, 9, "not vacuous: the nine bad glyph/master pairs carry diagnostics");
});
test("inspectFont diagnostics: no duplicates within one glyph and master", () => {
  for (const g of R.glyphs) for (const m of g.masters) {
    const keys = m.diagnostics.map((d) => core.format(d as never));
    assert.equal(new Set(keys).size, keys.length, `${g.glyph}/${m.master}: duplicate diagnostic`);
  }
});
test("inspectFont: a bad glyph does not stop the others; a font with several bad glyphs reports every one of them", () => {
  assert.deepEqual(R.glyphs.filter((g) => g.status === "error").map((g) => g.glyph), ["xa", "mb", "xb"]);
  // gb comes after the bad xa and mb, and is still inspected in full.
  assert.equal(gentry(R, "gb").masters.length, 4);
  assert.equal(gentry(R, "gb").status, "built");
  assert.equal(R.glyphs.length, 15);
});
test("inspectFont font-level diagnostics: kept apart (an array of their own), and none of the per-glyph ones are repeated there", () => {
  assert.ok(Array.isArray(R.diagnostics), "diagnostics is an array");
  const own = new Set(R.glyphs.flatMap((g) => g.masters.flatMap((m) => m.diagnostics.map((d) => core.format(d as never)))));
  for (const d of R.diagnostics) assert.ok(!own.has(core.format(d as never)), `glyph diagnostic repeated at font level: ${core.format(d as never)}`);
  assert.deepEqual(R.diagnostics, [], "this Font has nothing to report outside its glyphs");
});

// ================================================================ agrees with listCodepoints
test("inspectFont agrees with listCodepoints: a codepoint is \"error\" exactly when its glyph is error here, \"built\" otherwise", () => {
  const list = listCps(B, FONT);
  let seen = 0;
  for (const g of R.glyphs) for (const u of g.unicodes) {
    const cp = parseInt(u.slice(2), 16);
    const e = list.find((x) => x.codepoint === cp);
    assert.ok(e, `${u} listed`);
    assert.equal(e!.glyph, g.glyph, `${u} glyph`);
    assert.equal(e!.status, g.status, `${u} status`);
    seen++;
  }
  assert.equal(seen, 15, "codepoints seen"); // by hand: space 2 + H O a e n o s v 8 = 10; ga 1, xa 1, mb 1, gb 2 = 5; .notdef and xb none
});

// ================================================================ determinism, no change to the build
test("inspectFont is deterministic: two runs give identical JSON", () => {
  const a = JSON.stringify(inspectF(B, FONT));
  assert.equal(JSON.stringify(inspectF(B, FONT)), a);
  assert.ok(a.length > 1000, "not vacuous");
});
test("inspectFont does not change buildFont: its result is byte-identical before and after", () => {
  const before = JSON.stringify(core.buildFont(B));
  inspectF(B, FONT);
  const after = JSON.stringify(core.buildFont(B));
  // B holds bad glyphs, so buildFont gives only diagnostics (no built): the guard checks they are there.
  assert.ok(before.includes("diagnostics") && !before.includes("\"masters\""), "buildFont reported the errors and built nothing");
  assert.equal(after, before);
  // And on a clean Font, where buildFont does build.
  const C = bound(SAMPLE);
  const cb = JSON.stringify(core.buildFont(C));
  inspectF(C, FONT);
  assert.ok(cb.includes("masters"), "buildFont built something");
  assert.equal(JSON.stringify(core.buildFont(C)), cb);
});
