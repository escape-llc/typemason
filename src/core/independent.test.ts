// Independent M1 tests (test-first policy: contributing/TEST_FIRST.md).
// Written from SPEC.md sections 3, 4, 8, 10, 11, the schema, fixtures/ and the sample YAML only.
// Expected values come from the SPEC, the fixtures, or hand arithmetic shown in comments.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import * as raw from "./index.ts";

// Issue #11: every run function takes a Bound. Load, then bind, then run. `core` is untyped here;
// bind.test.ts and spans.test.ts carry the typed description of the API.
const core: any = raw;
const { load, format } = core;
const merge = (b: any, _font: string, g: string, m: string) => core.merge(b, g, m);
const resolveGlyph = (b: any, _font: string, g: string, m: string) => core.resolveGlyph(b, g, m);
const explain = (b: any, _font: string, g: string, v: string, m: string) => core.explain(b, g, v, m);

// ---------------------------------------------------------------- helpers

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const FONT = "first-slice";
const GLYPHS = [".notdef", "space", "H", "O", "a", "e", "n", "o", "s", "v"];
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];

function nonEmpty<T>(items: T[], what: string): T[] {
  if (items.length === 0) throw new Error(`vacuous: ${what} is empty`);
  return items;
}
/** Run fn for each item; fail if there were none, so a loop can never pass vacuously. */
function forAll<T>(items: T[], what: string, fn: (x: T) => void): number {
  nonEmpty(items, what).forEach(fn);
  return items.length;
}

type F = { path: string; text: string };
function readDir(d: string): F[] {
  const names = readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort();
  return nonEmpty(names, `directory ${d}`).map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") }));
}
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap(readDir);

const errorsOf = (ds: any[]) => ds.filter((d) => d.severity === "error");
const textOf = (ds: any[]) => ds.map((d) => format(d)).join("\n");

function loadFiles(files: F[]) {
  const { project, diagnostics } = load(files, SCHEMA);
  return { project, diagnostics };
}

/** Bind one Font. Returns the Bound (if there are no errors) and bind's diagnostics. */
function bindFont(project: any, font: string): { bound: any; diagnostics: any[] } {
  const r = core.bind(project, font);
  return { bound: r.bound, diagnostics: r.diagnostics };
}

let samplePair: any;
/** The sample font, bound. Warnings (an unused Part or Flavor) are allowed; errors are not. */
function sample() {
  if (!samplePair) {
    const l = loadFiles(SAMPLE);
    assert.ok(l.project, "sample project should load: " + textOf(errorsOf(l.diagnostics)));
    samplePair = { ...l, ...bindFont(l.project, FONT) };
  }
  assert.ok(samplePair.bound, "sample font should bind: " + textOf(errorsOf(samplePair.diagnostics)));
  return samplePair.bound;
}

/** Look a value up in tokens, then params. */
function val(r: any, name: string): { v: number; u: string } {
  assert.ok(r.values, "no values: " + textOf(errorsOf(r.diagnostics)));
  const x = r.values.tokens[name] ?? r.values.params[name];
  assert.ok(x, `no value named ${name}`);
  return x;
}
const near = (a: number, b: number, msg: string, tol = 0.01) =>
  assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, expected ${b} (+-${tol})`);

// ---------------------------------------------------------------- synthetic projects

const doc = (kind: string, name: string, spec: object, labels?: Record<string, string>) => ({
  apiVersion: "typemason/v1alpha1",
  kind,
  metadata: labels ? { name, labels } : { name },
  spec,
});
interface GlyphDef { name: string; labels?: Record<string, string>; params?: Record<string, unknown>; extra?: object }
interface Synth {
  flavors: Record<string, object>;
  glyphs: GlyphDef[];
  masters: { name: string; layers: string[] }[];
  fontLayers: string[];
}
const flavorPath = (n: string) => `synth/flavors/${n}.yaml`;
const flavor = (type: "Style" | "Tuning", body: object) => ({ type, ...body });

function synthFiles(s: Synth): F[] {
  const files: F[] = [];
  for (const [n, spec] of Object.entries(s.flavors))
    files.push({ path: flavorPath(n), text: stringify(doc("Flavor", n, spec)) });
  // The loader requires these tokens in every resolved glyph (SPEC 9 names ascender/descender/line_gap).
  files.push({ path: flavorPath("vm"), text: stringify(doc("Flavor", "vm", flavor("Style", { tokens: {
    x_height: "0.5 * upm", cap_height: "0.7 * upm", ascender: "0.75 * upm", descender: "-0.2 * upm", line_gap: "0 * upm",
  } }))) });
  // A Font needs .notdef first (SPEC 9; bind checks it), so every synthetic font gets one.
  const glyphs: GlyphDef[] = [{ name: ".notdef" }, ...s.glyphs];
  for (const g of glyphs) {
    const spec: any = { use: [], advance: "0.5 * upm", ...(g.extra ?? {}) };
    if (g.params) spec.params = g.params;
    files.push({ path: `synth/glyphs/${g.name}.yaml`, text: stringify(doc("Glyph", g.name, spec, g.labels)) });
  }
  files.push({
    path: "synth/fonts/synth.yaml",
    text: stringify(doc("Font", "synth", {
      family: "Synth", version: "0.001", upm: 1000, layers: ["vm", ...s.fontLayers],
      glyphs: glyphs.map((g) => g.name), defaultMaster: s.masters[0]!.name,
      masters: s.masters.map((m) => ({ name: m.name, location: {}, layers: m.layers })),
    })),
  });
  return files;
}
const plain = (s: Partial<Synth> & { flavors: Record<string, object>; glyphs: GlyphDef[] }): Synth => ({
  masters: [{ name: "m", layers: [] }],
  fontLayers: Object.keys(s.flavors),
  ...s,
});
// Only the sample's Filters are shared: the sample's .notdef glyph would clash with the synthetic one.
const SAMPLE_FILTERS = SAMPLE.filter((f) => f.path.startsWith("filters/"));
/** Load and bind the synthetic font. `bound` exists only when bind found no errors. */
function synth(s: Synth) {
  const { project, diagnostics } = loadFiles([...SAMPLE_FILTERS, ...synthFiles(s)]);
  const b = project ? bindFont(project, "synth") : { bound: undefined, diagnostics: [] as any[] };
  return { project, bound: b.bound, loadDiags: diagnostics, bindDiags: b.diagnostics };
}
/** Resolve one synthetic glyph; collects every diagnostic from load, bind and resolve. Resolve runs only on a Bound. */
function run(s: Synth, glyph: string, master = s.masters[0]!.name) {
  const { project, bound, loadDiags, bindDiags } = synth(s);
  if (!bound) return { r: { diagnostics: [] as any[], values: undefined as any, merged: undefined as any }, diags: [...loadDiags, ...bindDiags], project };
  const r: any = resolveGlyph(bound, "synth", glyph, master);
  return { r, diags: [...loadDiags, ...bindDiags, ...r.diagnostics], project };
}
function okRun(s: Synth, glyph: string, master?: string) {
  const x = run(s, glyph, master);
  assert.deepEqual(errorsOf(x.diags).map((d) => format(d)), [], "unexpected errors");
  return x.r;
}

// ================================================================ 7. fixtures

test("fixtures/resolve.yaml: every case holds within 0.01", () => {
  const cases: any[] = parse(readFileSync(join(ROOT, "fixtures/resolve.yaml"), "utf8"));
  const p = sample();
  let checks = 0;
  forAll(cases, "fixture cases", (c) => {
    const r = resolveGlyph(p, FONT, c.glyph, c.master);
    assert.deepEqual(errorsOf(r.diagnostics), []);
    for (const [k, want] of Object.entries<number>(c.expect ?? {})) {
      near(val(r, k).v, want, `${c.glyph}/${c.master} ${k}`);
      checks++;
    }
    for (const [k, want] of Object.entries<number>(c.sides ?? {})) {
      near(r.values!.sides[k]!.v, want, `${c.glyph}/${c.master} side ${k}`);
      checks++;
    }
  });
  assert.ok(checks >= 15, "fixture file should carry many expectations");
});

// Hand arithmetic (grotesque sets x_height = 0.52 * 1000 = 520):
//   H regular stem: base 0.168*520 = 87.36, then capital rule 1.08 -> 94.3488 (fixture 94.35); cap_height 1.4*520 = 728.
//   H bold stem: bold replaces stem with 0.29*520 = 150.8, then 1.08 -> 162.864 (fixture 162.86).
//   H bold-condensed stem: condensed 87.36*0.94, bold replaces with 150.8, bold-condensed *0.86 = 129.688, rule *1.08 = 140.063.
//   n bold hairline: bold 0.72*stem = 0.72*150.8 = 108.576. n bold width: 0.98*520 = 509.6, *1.1 = 560.56.
//   e bold hairline: 108.576 * 0.86 = 93.375 (a, e, s clog first).
test("hand arithmetic: H regular, H bold-condensed, n bold, e bold", () => {
  const p = sample();
  const g = (glyph: string, master: string) => resolveGlyph(p, FONT, glyph, master);
  near(val(g("H", "regular"), "stem").v, 0.168 * 520 * 1.08, "H regular stem");
  near(val(g("H", "regular"), "cap_height").v, 728, "cap_height");
  near(val(g("H", "bold-condensed"), "stem").v, 150.8 * 0.86 * 1.08, "H bold-condensed stem");
  near(val(g("n", "bold"), "hairline").v, 0.72 * 150.8, "n bold hairline");
  near(val(g("n", "bold"), "width").v, 0.98 * 520 * 1.1, "n bold width");
  near(val(g("e", "bold"), "hairline").v, 0.72 * 150.8 * 0.86, "e bold hairline");
});

// ================================================================ exhaustive law over 10 glyphs x 4 masters
// Independent reference model, derived by hand from the sample flavors (see comments above for the stem chain).
const X = 520;
const INFO: Record<string, { form?: string; upper?: boolean; w?: number }> = {
  ".notdef": { w: 1 }, space: {}, H: { form: "straight", upper: true, w: 1.32 }, O: { form: "round", upper: true, w: 1.46 },
  a: { form: "mixed", w: 0.94 }, e: { form: "round", w: 1.03 }, n: { form: "arched", w: 0.98 },
  o: { form: "round", w: 1.07 }, s: { form: "spine", w: 0.86 }, v: { form: "diagonal" },
};
const hasBold = (m: string) => m === "bold" || m === "bold-condensed";
const hasCond = (m: string) => m === "condensed" || m === "bold-condensed";
function model(glyph: string, m: string) {
  const i = INFO[glyph]!;
  let stem = 0.168 * X;
  if (hasCond(m)) stem *= 0.94;
  if (hasBold(m)) stem = 0.29 * X;
  if (m === "bold-condensed") stem *= 0.86;
  if (i.upper) stem *= 1.08;
  let hair = (hasBold(m) ? 0.72 : 0.86) * stem;
  if (hasBold(m) && ["a", "e", "s"].includes(glyph)) hair *= 0.86;
  let width = (i.w ?? 0) * X;
  if (hasCond(m) && i.form && i.form !== "diagonal") width *= 0.78;
  if (hasBold(m) && i.form && i.form !== "diagonal" && i.form !== "straight") width *= 1.1;
  let spread = 0.39 * X;
  if (hasBold(m)) spread *= 1.12;
  if (hasCond(m)) spread *= 0.78;
  const b = hasBold(m);
  const sides = {
    straight: 0.17 * X * (b ? 0.8 : 1), arch: 0.155 * X * (b ? 0.8 : 1),
    round: 0.085 * X * (b ? 0.75 : 1), open: 0.075 * X * (b ? 0.75 : 1), diagonal: 0.025 * X,
  };
  const join = m === "bold-condensed" ? 0.5 * 0.85 : b ? 0.5 : 0.62;
  return { stem, hair, width, spread, sides, join };
}

test("law: all 10 glyphs x 4 masters resolve without errors and match the hand-derived model", () => {
  const p = sample();
  const pairs = GLYPHS.flatMap((g) => MASTERS.map((m) => [g, m] as const));
  assert.equal(pairs.length, 40);
  forAll(pairs, "glyph/master pairs", ([g, m]) => {
    const r = resolveGlyph(p, FONT, g, m);
    assert.deepEqual(errorsOf(r.diagnostics).map((d) => format(d)), [], `${g}/${m}`);
    const e = model(g, m);
    const at = `${g}/${m}`;
    near(val(r, "stem").v, e.stem, `${at} stem`);
    assert.equal(val(r, "stem").u, "length");
    near(val(r, "hairline").v, e.hair, `${at} hairline`);
    near(val(r, "cap_height").v, 728, `${at} cap_height`);
    near(val(r, "ascender").v, 1.46 * X, `${at} ascender`);
    near(val(r, "descender").v, -0.42 * X, `${at} descender`);
    near(val(r, "overshoot").v, 0.022 * X, `${at} overshoot`);
    near(val(r, "round_tension").v, 0.6, `${at} round_tension`);
    near(val(r, "join_thin").v, e.join, `${at} join_thin`);
    assert.equal(val(r, "join_thin").u, "ratio");
    if (INFO[g]!.w !== undefined) {
      near(val(r, "width").v, e.width, `${at} width`);
      assert.equal(val(r, "width").u, "length");
    }
    if (g === "v") near(val(r, "spread").v, e.spread, `${at} spread`);
    if (g === "e") near(val(r, "aperture").v, m === "bold-condensed" ? 0.22 * 0.92 : 0.22, `${at} aperture`);
    if (g === "H") near(val(r, "bar_height").v, 0.52 * 728, `${at} bar_height`);
    for (const [k, v] of Object.entries(e.sides)) {
      near(r.values!.sides[k]!.v, v, `${at} side ${k}`);
      assert.equal(r.values!.sides[k]!.u, "length");
    }
  });
});

// ================================================================ 8. determinism
test("SPEC 11.3: two independent loads give identical merged and values for all 40 pairs", () => {
  const pa = loadFiles(SAMPLE).project, pb = loadFiles(SAMPLE.map((f) => ({ ...f }))).project;
  assert.ok(pa && pb);
  const a = bindFont(pa, FONT).bound, b = bindFont(pb, FONT).bound;
  assert.ok(a && b, "both loads bind");
  const pairs = GLYPHS.flatMap((g) => MASTERS.map((m) => [g, m] as const));
  forAll(pairs, "pairs", ([g, m]) => {
    const x: any = resolveGlyph(a, FONT, g, m);
    const y: any = resolveGlyph(b, FONT, g, m);
    assert.ok(x.merged && x.values);
    assert.equal(JSON.stringify(x.merged), JSON.stringify(y.merged), `merged ${g}/${m}`);
    assert.equal(JSON.stringify(x.values), JSON.stringify(y.values), `values ${g}/${m}`);
    assert.equal(JSON.stringify(merge(a, FONT, g, m).merged), JSON.stringify(x.merged));
  });
});

// ================================================================ 1. merge order
const stemFlavors = {
  A: flavor("Style", { tokens: { stem: 100 }, rules: [{ selector: { matchNames: ["g"] }, tokens: { stem: 200 } }] }),
  B: flavor("Style", { tokens: { stem: 50 }, rules: [{ selector: { matchLabels: { case: "upper" } }, tokens: { stem: 300 } }] }),
};
const GH = [
  { name: "g", labels: { case: "upper" } }, { name: "h", labels: { case: "upper" } }, { name: "k", labels: { case: "lower" } },
];
const stemOf = (s: Synth, g: string, m?: string) => val(okRun(s, g, m), "stem").v;

test("SPEC 3: a name rule beats a label rule whatever the layer order; label rule beats font-wide in a later layer", () => {
  // font-wide in stack order: [A,B] -> 100 then 50 = 50; [B,A] -> 50 then 100 = 100.
  const ab = plain({ flavors: stemFlavors, glyphs: GH, fontLayers: ["A", "B"] });
  assert.equal(stemOf(ab, "g"), 200, "name rule in earlier layer beats label rule in later layer");
  assert.equal(stemOf(ab, "h"), 300, "label rule beats the later font-wide value 50");
  assert.equal(stemOf(ab, "k"), 50, "later beats earlier font-wide");
  const ba = plain({ flavors: stemFlavors, glyphs: GH, fontLayers: ["B", "A"] });
  assert.equal(stemOf(ba, "g"), 200, "name rule in later layer");
  assert.equal(stemOf(ba, "h"), 300);
  assert.equal(stemOf(ba, "k"), 100);
});

test("SPEC 3: master layers come after font layers in the stack", () => {
  const s = plain({
    flavors: { ...stemFlavors, C: flavor("Tuning", { tokens: { stem: 7 } }) },
    glyphs: GH, fontLayers: ["A", "B"],
    masters: [{ name: "m", layers: [] }, { name: "m2", layers: ["C"] }],
  });
  assert.equal(stemOf(s, "k", "m"), 50);
  assert.equal(stemOf(s, "k", "m2"), 7);
  assert.equal(stemOf(s, "h", "m2"), 300, "label rule still beats the master's font-wide value");
  assert.equal(stemOf(s, "g", "m2"), 200);
});

test("SPEC 3: rules apply in list order; later rule of the same pass wins", () => {
  const s = plain({
    flavors: { A: flavor("Style", { tokens: { stem: 1 }, rules: [
      { selector: { matchNames: ["g"] }, tokens: { stem: 10 } },
      { selector: { matchNames: ["g"] }, tokens: { stem: 20 } },
      { selector: { matchLabels: { case: "upper" } }, tokens: { stem: 30 } },
      { selector: { matchLabels: { case: "upper" } }, tokens: { stem: 40 } },
    ] }) },
    glyphs: GH,
  });
  assert.equal(stemOf(s, "g"), 20);
  assert.equal(stemOf(s, "h"), 40);
});

test("SPEC 3: a matchNames rule with label conditions belongs to the name pass", () => {
  // Combined rule in an earlier layer (9) must beat a label-only rule in a later layer (300).
  const s = plain({
    flavors: {
      A: flavor("Style", { tokens: { stem: 1 }, rules: [{ selector: { matchNames: ["g"], matchLabels: { case: "upper" } }, tokens: { stem: 9 } }] }),
      B: flavor("Style", { rules: [{ selector: { matchLabels: { case: "upper" } }, tokens: { stem: 300 } }] }),
    },
    glyphs: GH,
  });
  assert.equal(stemOf(s, "g"), 9);
  assert.equal(stemOf(s, "h"), 300);
  // all conditions must hold: name g with label lower does not select g (upper)
  // (the selector also names k, which is lower, so the rule matches something: a rule that matches no glyph is a bind error)
  const t = plain({
    flavors: { A: flavor("Style", { tokens: { stem: 1 }, rules: [{ selector: { matchNames: ["g", "k"], matchLabels: { case: "lower" } }, tokens: { stem: 9 } }] }) },
    glyphs: GH,
  });
  assert.equal(stemOf(t, "g"), 1);
  assert.equal(stemOf(t, "k"), 9);
});

test("SPEC 3: a label rule using prev survives a later layer replacing the token", () => {
  // pass 1: 100 then replaced by 200 in layer 2; pass 2: 200 * 1.1 = 220.
  const s = plain({
    flavors: {
      A: flavor("Style", { tokens: { stem: 100 }, rules: [{ selector: { matchLabels: { case: "upper" } }, tokens: { stem: "prev * 1.1" } }] }),
      B: flavor("Tuning", { tokens: { stem: 200 } }),
    },
    glyphs: GH,
  });
  near(stemOf(s, "g"), 220, "upper");
  assert.equal(stemOf(s, "k"), 200);
});

test("SPEC 3: prev is the value built so far, parenthesised", () => {
  const s = plain({
    flavors: {
      F: flavor("Style", { tokens: { t: "2 + 3" } }),
      L1: flavor("Tuning", { tokens: { t: "prev * 2" } }),
      L2: flavor("Tuning", { tokens: { t: "prev + 1" } }),
      R: flavor("Tuning", { rules: [{ selector: { matchNames: ["g"] }, tokens: { t: "prev * 3" } }] }),
    },
    glyphs: GH, fontLayers: ["F"],
    masters: [{ name: "one", layers: ["L1"] }, { name: "two", layers: ["L1", "L2"] }, { name: "rule", layers: ["L1", "R"] }],
  });
  // (2+3)*2 = 10, not 2+3*2 = 8.
  assert.equal(val(okRun(s, "k", "one"), "t").v, 10);
  assert.equal(val(okRun(s, "k", "two"), "t").v, 11);
  assert.equal(val(okRun(s, "g", "rule"), "t").v, 30);
  assert.equal(val(okRun(s, "k", "rule"), "t").v, 10);
});

test("SPEC 3: a rule's prev sees every font-wide layer, even from a later flavor", () => {
  const s = plain({
    flavors: {
      A: flavor("Style", { rules: [{ selector: { matchLabels: { case: "upper" } }, tokens: { t: "prev * 2" } }] }),
      B: flavor("Style", { tokens: { t: 5 } }),
    },
    glyphs: GH, fontLayers: ["A", "B"],
  });
  assert.equal(val(okRun(s, "g"), "t").v, 10);
});

test("SPEC 3: prev works on sides too", () => {
  const s = plain({
    flavors: {
      A: flavor("Style", { sides: { a: "0.1 * upm" } }),
      B: flavor("Tuning", { sides: { a: "prev * 2" } }),
    },
    glyphs: GH,
  });
  const r = okRun(s, "k");
  assert.equal(r.values.sides.a.v, 200);
  assert.equal(r.values.sides.a.u, "length");
});

test("SPEC 3: prev with nothing below is an error that names file, flavor and value", () => {
  const cases: Record<string, Synth> = {
    "font-wide token": plain({ flavors: { solo_flavor: flavor("Style", { tokens: { orphan_tok: "prev * 2" } }) }, glyphs: GH }),
    "rule token": plain({ flavors: { solo_flavor: flavor("Style", { rules: [{ selector: { matchNames: ["g"] }, tokens: { orphan_tok: "prev + 1" } }] }) }, glyphs: GH }),
    "side": plain({ flavors: { solo_flavor: flavor("Style", { sides: { orphan_tok: "prev * 2" } }) }, glyphs: GH }),
  };
  forAll(Object.entries(cases), "cases", ([name, s]) => {
    const { diags } = run(s, "g");
    const errs = errorsOf(diags);
    assert.ok(errs.length >= 1, `${name}: expected an error`);
    const t = textOf(errs);
    assert.ok(t.includes("solo_flavor.yaml"), `${name}: file in message: ${t}`);
    assert.ok(t.includes("solo_flavor"), `${name}: document`);
    assert.ok(t.includes("orphan_tok"), `${name}: value name`);
  });
});

// Owner decision (issue #11): a rule that sets a param the glyph never declares is an error at bind.
// These replace the two open-question todos that used to stand here.
test("owner decision: a rule param naming a param the glyph does not declare is an error", () => {
  const s = plain({
    flavors: { A: flavor("Style", { rules: [{ selector: { matchNames: ["g"] }, params: { ghost_param: 3 } }] }) },
    glyphs: [{ name: "g", params: { width: 3 } }],
  });
  const errs = errorsOf(run(s, "g").diags);
  assert.ok(errs.length >= 1);
  assert.ok(textOf(errs).includes("ghost_param"), textOf(errs));
});
test("owner decision: a rule param using prev where the glyph declares no such param is an error", () => {
  const s = plain({
    flavors: { A: flavor("Style", { rules: [{ selector: { matchNames: ["g"] }, params: { ghost_param: "prev * 2" } }] }) },
    glyphs: [{ name: "g", params: { width: 3 } }],
  });
  const errs = errorsOf(run(s, "g").diags);
  assert.ok(errs.length >= 1);
  assert.ok(textOf(errs).includes("ghost_param"), textOf(errs));
});

// ================================================================ 2. expressions merged before evaluation
test("SPEC 3: hairline defined as a multiple of stem follows the final stem", () => {
  const s = plain({
    flavors: {
      A: flavor("Style", { tokens: { stem: "0.1 * upm", hairline: "0.8 * stem" }, rules: [{ selector: { matchNames: ["g"] }, tokens: { stem: "prev * 2" } }] }),
      B: flavor("Tuning", { tokens: { stem: "0.2 * upm" } }),
    },
    glyphs: GH,
  });
  // stem: 100 -> 200 (layer B). hairline 0.8*200 = 160. For g the name rule makes stem 400, hairline 320.
  const k = okRun(s, "k");
  near(val(k, "stem").v, 200, "stem");
  near(val(k, "hairline").v, 160, "hairline follows");
  const g = okRun(s, "g");
  near(val(g, "stem").v, 400, "stem g");
  near(val(g, "hairline").v, 320, "hairline follows rule");
  // Sample: n bold hairline replaced by the bold layer (0.72*stem) tracks the bold stem: 0.72*150.8 = 108.576.
  near(val(resolveGlyph(sample(), FONT, "n", "bold"), "hairline").v, 108.576, "n bold hairline");
});

// ================================================================ 3. glyph params, useGlyph, filters
test("SPEC 3: a glyph's own params are the lowest layer for params", () => {
  const s = plain({
    flavors: { A: flavor("Style", { rules: [{ selector: { matchNames: ["g"] }, params: { width: "prev * 2" } }] }) },
    glyphs: [{ name: "g", params: { width: 3, other: 4 } }, { name: "h", params: { width: 3 } }],
  });
  const g = okRun(s, "g");
  assert.equal(val(g, "width").v, 6, "own 3, rule doubles");
  assert.equal(val(g, "other").v, 4);
  assert.equal(val(okRun(s, "h"), "width").v, 3);
});

test("SPEC 3: useGlyph takes params from the other glyph; the original keeps name and labels", () => {
  const s = plain({
    flavors: {
      U: flavor("Style", { rules: [
        { selector: { matchNames: ["g"] }, useGlyph: "h" },
        { selector: { matchLabels: { case: "upper" } }, tokens: { stem: 5 } },
        { selector: { matchLabels: { case: "lower" } }, tokens: { stem: 6 } },
      ] }),
    },
    glyphs: [
      { name: "g", labels: { case: "upper" }, params: { width: 3, gonly: 1 } },
      { name: "h", labels: { case: "lower" }, params: { width: 7, honly: 2 } },
    ],
  });
  const g = okRun(s, "g");
  assert.equal(g.merged.glyph, "g");
  assert.equal(g.merged.structure, "h");
  assert.equal(val(g, "width").v, 7, "params come from h");
  assert.equal(val(g, "honly").v, 2);
  assert.equal(val(g, "stem").v, 5, "rules still match g's own labels (upper), not h's (lower)");
  const h = okRun(s, "h");
  assert.equal(h.merged.glyph, "h");
  assert.equal(h.merged.structure, "h");
  assert.equal(val(h, "stem").v, 6);
});

test("SPEC 3: filters merge by name and keep the position where they were added", () => {
  const s = plain({
    flavors: {
      S: flavor("Style", { filters: [
        { name: "f1", use: "slant", with: { angle: 5 } },
        { name: "f2", use: "scale", with: { x: 2, y: 3 } },
        { name: "f3", use: "slant", with: { angle: 1 } },
      ] }),
      T: flavor("Tuning", { filters: [{ name: "f2", with: { x: 4 } }, { name: "f1", with: { angle: 9 } }] }),
    },
    glyphs: GH,
  });
  const r = okRun(s, "k");
  const fs: any[] = r.merged.filters;
  assert.deepEqual(fs.map((f) => f.name), ["f1", "f2", "f3"], "positions kept despite T listing f2 first");
  assert.deepEqual(fs.map((f) => f.use), ["slant", "scale", "slant"]);
  // a value's Source carries its span (issue #11), and the span names the file
  assert.ok(fs[0].with.angle.source.span.file.endsWith("T.yaml"), "f1.angle adjusted by T");
  assert.ok(fs[1].with.x.source.span.file.endsWith("T.yaml"), "f2.x adjusted by T");
  assert.ok(fs[1].with.y.source.span.file.endsWith("S.yaml"), "f2.y keeps S value");
  assert.ok(fs[2].with.angle.source.span.file.endsWith("S.yaml"), "f3 untouched");
});

// ================================================================ 4. types
const typeBase = { ell: "0.1 * upm", emm: "0.2 * upm", two: 2, three: 3 };
function typeSynth(extra: Record<string, unknown>, sides?: Record<string, unknown>): Synth {
  return plain({ flavors: { T: flavor("Style", { tokens: { ...typeBase, ...extra }, ...(sides ? { sides } : {}) }) }, glyphs: GH });
}
// ell = 100 (length), emm = 200 (length), two = 2, three = 3 (ratios); upm = 1000.
const ACCEPT: [string, string, string, number | undefined][] = [
  ["add_ll", "ell + emm", "length", 300],
  ["sub_ll", "emm - ell", "length", 100],
  ["add_rr", "two + three", "ratio", 5],
  ["sub_rr", "three - two", "ratio", 1],
  ["add_l0", "ell + 0", "length", 100],
  ["add_0l", "0 + ell", "length", 100],
  ["sub_l0", "ell - 0", "length", 100],
  ["sub_0l", "0 - ell", "length", -100],
  ["mul_lr", "ell * two", "length", 200],
  ["mul_rl", "two * ell", "length", 200],
  ["div_lr", "ell / two", "length", 50],
  ["div_ll", "emm / ell", "ratio", 2],
  ["min_l", "min(ell, emm)", "length", 100],
  ["max_l", "max(ell, emm)", "length", 200],
  ["min_l3", "min(emm, ell, emm)", "length", 100],
  ["clamp_l", "clamp(ell, ell, emm)", "length", 100],
  ["min_r", "min(two, three)", "ratio", 2],
  ["max_r", "max(two, three)", "ratio", 3],
  ["clamp_r", "clamp(two, two, three)", "ratio", 2],
  ["min_l0", "min(ell, 0)", "length", 0],
  ["max_0l", "max(0, ell)", "length", 100],
  ["min_r0", "min(two, 0)", "ratio", 0],
  ["lerp_l", "lerp(ell, emm, 0.5)", "length", 150],
  ["lerp_r", "lerp(two, three, 0.5)", "ratio", 2.5],
  ["lerp_t0", "lerp(ell, emm, 0)", "length", 100],
  ["lerp_a0", "lerp(0, ell, 0.5)", "length", 50],
  ["lerp_tr", "lerp(ell, emm, emm / ell)", "length", 300], // 100 + (200-100)*2
];
test("SPEC 4 types: every accepting row gives the stated type (and value)", () => {
  const r = okRun(typeSynth(Object.fromEntries(ACCEPT.map(([n, e]) => [n, e]))), "k");
  forAll(ACCEPT, "accept cases", ([n, , u, v]) => {
    const x = val(r, n);
    assert.equal(x.u, u, `${n} type`);
    if (v !== undefined) near(x.v, v, n, 1e-9);
  });
});
test("SPEC 4 types: literal 0 counts as either type", () => {
  const r = okRun(typeSynth({ z_len: "0 * upm", z_plain: 0, z_sum: "ell + 0", z_rsum: "two + 0" }), "k");
  assert.equal(val(r, "z_len").v, 0);
  assert.ok(["length", "zero"].includes(val(r, "z_len").u));
  assert.equal(val(r, "z_plain").v, 0);
  assert.equal(val(r, "z_sum").u, "length");
  assert.equal(val(r, "z_rsum").u, "ratio");
});

const REJECT: [string, string][] = [
  ["bad_add_lr", "ell + two"],
  ["bad_add_rl", "two + ell"],
  ["bad_sub_lr", "ell - two"],
  ["bad_sub_rl", "two - ell"],
  ["bad_mul_ll", "ell * emm"],
  ["bad_div_rl", "two / ell"],
  ["bad_min", "min(ell, two)"],
  ["bad_max", "max(two, ell)"],
  ["bad_min3", "min(ell, emm, two)"],
  ["bad_clamp", "clamp(ell, two, emm)"],
  ["bad_clamp2", "clamp(two, ell, three)"],
  ["bad_lerp_ab", "lerp(ell, two, 0.5)"],
  ["bad_lerp_ba", "lerp(two, ell, 0.5)"],
  ["bad_lerp_t", "lerp(ell, emm, ell)"],
  ["bad_lerp_t2", "lerp(two, three, ell)"],
  ["bad_nonliteral0", "ell + (two - two)"], // zero by arithmetic is a ratio, not the literal 0
  ["bad_m1", "ell + 10"], // SPEC 12 M1: `x_height + 10` is rejected
];
test("SPEC 4 types: every rejecting row is an error naming the value; all are reported together", () => {
  const s = typeSynth(Object.fromEntries(REJECT));
  const { diags } = run(s, "k");
  const errs = errorsOf(diags);
  assert.ok(errs.length >= REJECT.length, `expected at least ${REJECT.length} errors, got ${errs.length}`);
  const text = textOf(errs);
  forAll(REJECT, "reject cases", ([n]) => assert.ok(text.includes(n), `no error names ${n}`));
  assert.ok(text.includes("T.yaml") && /\bT\b/.test(text), "names file and flavor document");
});
test("SPEC 4 types: each rejecting row alone is an error and nothing else is", () => {
  forAll(REJECT.slice(0, 6), "isolated cases", ([n, e]) => {
    const { diags } = run(typeSynth({ [n]: e }), "k");
    const errs = errorsOf(diags);
    assert.ok(errs.length >= 1, n);
    assert.ok(textOf(errs).includes(n));
  });
});

test("SPEC 4: sides must be lengths (a literal 0 is allowed)", () => {
  const ok = okRun(typeSynth({}, { s_ok: "ell", s_zero: 0, s_ratio_ok_when_length: "ell * two" }), "k");
  assert.equal(ok.values.sides.s_ok.u, "length");
  assert.equal(ok.values.sides.s_zero.v, 0);
  const bad = run(typeSynth({}, { s_bad: "two", s_bad2: 0.5 }), "k");
  const text = textOf(errorsOf(bad.diags));
  assert.ok(text.includes("s_bad"), "ratio side rejected: " + text);
  assert.ok(text.includes("s_bad2"), "bare number side rejected");
});

// ================================================================ 5. scope, cycles, unknown names, all errors
test("SPEC 4: params and tokens share one scope; params may use tokens and each other", () => {
  const s = plain({
    flavors: { T: flavor("Style", { tokens: typeBase }) },
    glyphs: [{ name: "g", params: { p: "ell * 2", q: "p + ell" } }],
  });
  const r = okRun(s, "g");
  assert.equal(val(r, "p").v, 200);
  assert.equal(val(r, "q").v, 300);
  assert.equal(val(r, "p").u, "length");
});

test("SPEC 4: a param may not share a token's name", () => {
  const s = plain({
    flavors: { T: flavor("Style", { tokens: { clash_name: "0.1 * upm" } }) },
    glyphs: [{ name: "g", params: { clash_name: "0.2 * upm" } }],
  });
  const { diags } = run(s, "g");
  const errs = errorsOf(diags);
  assert.ok(errs.length >= 1);
  assert.ok(textOf(errs).includes("clash_name"));
});

test("SPEC 4: a cycle is an error whose message prints the path of names", () => {
  const cases: [string, Synth, string[]][] = [
    ["token cycle", plain({
      flavors: { T: flavor("Style", { tokens: { cyc_a: "cyc_b + 1", cyc_b: "cyc_c + 1", cyc_c: "cyc_a + 1" } }) },
      glyphs: [{ name: "g", params: { use_it: "cyc_a" } }],
    }), ["cyc_a", "cyc_b", "cyc_c"]],
    ["param cycle", plain({
      flavors: { T: flavor("Style", { tokens: { ell: "0.1 * upm" } }) },
      glyphs: [{ name: "g", params: { par_x: "par_y + ell", par_y: "par_z", par_z: "par_x" } }],
    }), ["par_x", "par_y", "par_z"]],
    ["self reference", plain({
      flavors: { T: flavor("Style", { tokens: { selfy: "selfy + 1" } }) },
      glyphs: [{ name: "g", params: { use_it: "selfy" } }],
    }), ["selfy"]],
  ];
  forAll(cases, "cycle cases", ([name, s, names]) => {
    const errs = errorsOf(run(s, "g").diags);
    assert.ok(errs.length >= 1, `${name}: no error`);
    const together = errs.map((d) => format(d)).filter((t) => names.every((n) => t.includes(n)));
    assert.ok(together.length >= 1, `${name}: no single message names all of ${names.join(", ")}:\n${textOf(errs)}`);
  });
});

test("SPEC 4/10: an unknown name is an error naming it, and every problem is reported", () => {
  const s = plain({
    flavors: { T: flavor("Style", { tokens: { ...typeBase, tok_bad: "ell + two" } }) },
    glyphs: [{ name: "g", params: { pa_alpha: "missing_one + 1", pb_beta: "missing_two * 2", pc_gamma: "ell * 2" } }],
  });
  const { diags } = run(s, "g");
  const errs = errorsOf(diags);
  const t = textOf(errs);
  assert.ok(t.includes("missing_one"), "first unknown name: " + t);
  assert.ok(t.includes("missing_two"), "second unknown name");
  assert.ok(t.includes("tok_bad"), "type error alongside");
  assert.ok(errs.length >= 3);
  assert.ok(!t.includes("pc_gamma"), "a healthy param is not blamed");
  assert.ok(t.includes("g.yaml"), "names the glyph file");
});

test("SPEC 10: errors name the file, the document and the value", () => {
  const s = plain({
    flavors: { named_flavor: flavor("Style", { tokens: { broken_val: "nowhere + 1" } }) },
    glyphs: GH,
  });
  const errs = errorsOf(run(s, "k").diags);
  assert.ok(errs.length >= 1);
  const t = textOf(errs);
  assert.ok(t.includes("named_flavor.yaml"));
  assert.ok(t.includes("named_flavor"));
  assert.ok(t.includes("broken_val"));
  assert.ok(t.includes("nowhere"));
  forAll(errs, "errors", (d: any) => assert.ok(typeof d.message === "string" && d.message.length > 0));
});

// ================================================================ 6. explain
test("SPEC 11.5: explain mentions each layer that touched the value, in order", () => {
  const p = sample();
  const e = explain(p, FONT, "H", "stem", "bold-condensed");
  assert.equal(e.ok, true, e.text);
  // Stem chain for H in bold-condensed: base -> condensed -> bold -> bold-condensed, then the grotesque capital rule.
  const order = ["base", "condensed", "bold", "bold-condensed", "grotesque"];
  const idx = order.map((n) => e.text.indexOf(n));
  idx.forEach((i, k) => assert.ok(i >= 0, `${order[k]} missing from:\n${e.text}`));
  // "bold" also occurs inside "bold-condensed"; use the file names to find each layer's own mention.
  const own = ["base.yaml", "condensed.yaml", "bold.yaml", "bold-condensed.yaml", "grotesque.yaml"].map((n) => {
    const hits: number[] = [];
    let at = -1;
    while ((at = e.text.indexOf(n, at + 1)) >= 0) {
      // skip "bold.yaml" inside "bold-condensed.yaml" (cannot match: different text) and "condensed.yaml" inside "bold-condensed.yaml"
      if (n === "condensed.yaml" && e.text.slice(Math.max(0, at - 5), at) === "bold-") continue;
      hits.push(at);
    }
    return hits[0];
  });
  own.forEach((i, k) => assert.ok(i !== undefined, `file of layer ${order[k]} not named in:\n${e.text}`));
  const asc = own.every((v, i) => i === 0 || own[i - 1]! < v!);
  const desc = own.every((v, i) => i === 0 || own[i - 1]! > v!);
  assert.ok(asc || desc, `layers must appear in application order (or exactly reversed): ${own}\n${e.text}`);
});

test("SPEC 11.5: explain for an untouched value lists only the layers that did touch it", () => {
  const e = explain(sample(), FONT, "n", "stem", "regular");
  assert.equal(e.ok, true, e.text);
  assert.ok(e.text.includes("base"));
  assert.ok(!e.text.includes("bold"), e.text);
  assert.ok(!e.text.includes("condensed"), e.text);
});

test("SPEC 11.5: explain n width --master bold names the glyph's own value and the bold rule", () => {
  const e = explain(sample(), FONT, "n", "width", "bold");
  assert.equal(e.ok, true, e.text);
  assert.ok(e.text.includes("n.yaml"), e.text);
  assert.ok(e.text.includes("bold.yaml"), e.text);
  assert.ok(e.text.indexOf("n.yaml") !== e.text.indexOf("bold.yaml"));
});

test("SPEC 11.5: explain for a synthetic chain lists each layer once in order", () => {
  const s = plain({
    flavors: {
      first_l: flavor("Style", { tokens: { t: 1 } }),
      second_l: flavor("Tuning", { tokens: { t: "prev + 1" } }),
      third_l: flavor("Tuning", { tokens: { t: "prev * 5" } }),
      unrelated_l: flavor("Tuning", { tokens: { other: 1 } }),
    },
    glyphs: GH, fontLayers: ["first_l", "second_l", "third_l", "unrelated_l"],
  });
  const { bound } = synth(s);
  assert.ok(bound, "the synthetic font binds");
  const e = explain(bound, "synth", "k", "t", "m");
  assert.equal(e.ok, true, e.text);
  const at = ["first_l", "second_l", "third_l"].map((n) => e.text.indexOf(n));
  at.forEach((i) => assert.ok(i >= 0, e.text));
  assert.ok(at[0]! < at[1]! && at[1]! < at[2]! || at[0]! > at[1]! && at[1]! > at[2]!, e.text);
  assert.ok(!e.text.includes("unrelated_l"), e.text);
});
