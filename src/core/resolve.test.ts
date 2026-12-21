import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { generate } from "../../tools/gen-grammar.ts";
import * as raw from "./index.ts";
import type { SourceFile } from "./index.ts";

// Everything runs on a Bound now (issue #11): load, then bind, then merge/resolve/explain take the Bound.
// `core` is untyped here on purpose; spans.test.ts and bind.test.ts carry the typed description of the API.
const core: any = raw;
const { format } = core;

const root = fileURLToPath(new URL("../..", import.meta.url));
const schema = parse(readFileSync(join(root, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const sample = (): SourceFile[] => ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) =>
  readdirSync(join(root, "foundry", d)).filter((f) => f.endsWith(".yaml")).map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(root, "foundry", d, f), "utf8") })));
const loaded = (files = sample()) => { const r = core.load(files, schema); assert.deepEqual(r.diagnostics, []); return r.project; };
/** Bind the sample font; warnings (an unused Part or Flavor) are fine, errors are not. */
const bound = (files = sample()) => {
  const b = core.bind(loaded(files), "first-slice");
  assert.deepEqual(b.diagnostics.filter((d: any) => d.severity === "error").map(format), []);
  assert.ok(b.bound, "the sample font binds");
  return b.bound;
};
const edit = (files: SourceFile[], path: string, from: string, to: string) =>
  files.map((f) => (f.path === path ? (assert.ok(f.text.includes(from), `stale edit: ${from}`), { ...f, text: f.text.replace(from, to) }) : f));
/** Every error bind or resolve reports for one glyph in one master, as formatted lines. */
const messages = (files: SourceFile[], glyph: string, master: string): string[] => {
  const b = core.bind(loaded(files), "first-slice");
  const errors = b.diagnostics.filter((d: any) => d.severity === "error").map(format);
  if (!b.bound) return errors;
  return [...errors, ...core.resolveGlyph(b.bound, glyph, master).diagnostics.map(format)];
};
const FONT_GLYPHS: string[] = parse(readFileSync(join(root, "foundry/fonts/first-slice.yaml"), "utf8")).spec.glyphs;
const FONT_MASTERS: string[] = parse(readFileSync(join(root, "foundry/fonts/first-slice.yaml"), "utf8")).spec.masters.map((m: any) => m.name);

test("the generated parser matches expr.peggy", () =>
  assert.equal(readFileSync(join(root, "src/core/expr.parser.js"), "utf8"), generate(), "run: npx tsx tools/gen-grammar.ts"));

const near = (a: number | undefined, b: number, what: string) => assert.ok(a !== undefined && Math.abs(a - b) <= 0.01, `${what}: got ${a}, expected ${b}`);
for (const c of parse(readFileSync(join(root, "fixtures/resolve.yaml"), "utf8")) as any[])
  test(`resolve.yaml: ${c.glyph} / ${c.master}`, () => {
    const r = core.resolveGlyph(bound(), c.glyph, c.master);
    assert.deepEqual(r.diagnostics.map(format), []);
    for (const [k, want] of Object.entries<number>(c.expect))
      near((r.values!.params[k] ?? r.values!.tokens[k])?.v, want, `${c.glyph}.${k}`);
    for (const [k, want] of Object.entries<number>(c.sides ?? {})) near(r.values!.sides[k]?.v, want, `side ${k}`);
  });

test("every glyph resolves in every master", () => {
  const b = bound();
  assert.ok(FONT_GLYPHS.length === 10 && FONT_MASTERS.length === 4);
  for (const g of FONT_GLYPHS) for (const m of FONT_MASTERS)
    assert.deepEqual(core.resolveGlyph(b, g, m).diagnostics.map(format), [], `${g} / ${m}`);
});

test("x_height + 10 is rejected: a length plus a ratio", () => {
  const m = messages(edit(sample(), "glyphs/o.yaml", "1.07 * x_height", "x_height + 10"), "o", "regular");
  assert.equal(m.length, 1, m.join("\n")); // the same error in every glyph and master is reported once
  assert.match(m[0]!, /^glyphs\/o\.yaml:\d+:\d+: error: Glyph\/o spec\.params\.width\b/);
  assert.ok(m[0]!.includes("x_height + 10"), "names the value");
  assert.match(m[0]!, /^glyphs\/o\.yaml:7:\d+/, "glyphs/o.yaml line 7 is the params line");
  assert.match(m[0]!, /must be the same type/);
});
test("a literal 0 mixes with lengths", () => {
  const r = core.resolveGlyph(bound(), "H", "regular");
  assert.equal(r.values!.tokens.line_gap?.v, 0);
});
test("a length cannot be multiplied by a length, or a ratio divided by one", () => {
  for (const [expr, msg] of [["x_height * stem", /multiply a length by a length/], ["0.5 / x_height", /divide a ratio by a length/]] as const) {
    const m = messages(edit(sample(), "glyphs/o.yaml", "1.07 * x_height", expr), "o", "regular");
    assert.match(m.join("\n"), msg, expr);
  }
});
test("sides must be lengths", () => {
  const m = messages(edit(sample(), "flavors/base.yaml", "straight: 0.17 * x_height", "straight: 0.17"), "n", "regular");
  assert.match(m.join("\n"), /side "straight" must be a length/);
});
test("all problems are reported, not just the first", () => {
  let files = edit(sample(), "glyphs/o.yaml", "1.07 * x_height", "x_height + 10");
  files = edit(files, "flavors/base.yaml", "stem: 0.168 * x_height", "stem: 0.168 * x_hieght");
  const m = messages(files, "o", "regular").join("\n");
  assert.match(m, /unknown name "x_hieght"/);
  assert.match(m, /must be the same type/);
});
test("cycles print their path", () => {
  const m = messages(edit(sample(), "flavors/base.yaml", "stem: 0.168 * x_height", "stem: hairline"), "n", "regular").join("\n");
  assert.match(m, /cycle: (stem → hairline → stem|hairline → stem → hairline)/);
});
test("prev with nothing underneath is an error that names the value", () => {
  const files = edit(sample(), "flavors/bold.yaml", "join_thin: 0.5", "join_thin: 0.5\n    overshoot2: prev * 2");
  const m = messages(files, "n", "bold").join("\n");
  assert.match(m, /flavors\/bold\.yaml:\d+:\d+: error: Flavor\/bold spec\.tokens\.overshoot2\b/);
  assert.ok(m.includes("prev * 2"), "names the value");
  assert.match(m, /uses prev, but nothing earlier sets "overshoot2"/);
});
test("specific beats general, then later beats earlier", () => {
  // Bold replaces stem, yet the capitals' 1.08 correction still applies on top.
  const b = bound();
  const h = core.resolveGlyph(b, "H", "bold").values!;
  const n = core.resolveGlyph(b, "n", "bold").values!;
  near(h.tokens.stem?.v! / n.tokens.stem?.v!, 1.08, "H/n stem ratio in bold");
});

test("explain lists each layer, lowest first, each with its span", () => {
  const b = bound();
  const e = core.explain(b, "n", "width", "bold");
  assert.ok(e.ok, e.text);
  assert.match(e.text, /n width, master bold: 560\.56 \(length\)/);
  // glyphs/n.yaml line 7 "  params: { width: 0.98 * x_height }": the value starts at col 20.
  assert.match(e.text, /1\. glyphs\/n\.yaml:7:20\b.*Glyph\/n spec\.params\.width.*0\.98 \* x_height/);
  // flavors/bold.yaml line 18 "      params: { width: prev * 1.1 }": the value starts at col 24.
  assert.match(e.text, /2\. flavors\/bold\.yaml:18:24\b.*Flavor\/bold spec\.rules\[0\]\.params\.width.*prev \* 1\.1/);
  assert.match(core.explain(b, "n", "stem", "bold").text, /grotesque|base/);
  assert.match(core.explain(b, "n", "nope", "bold").text, /has no value "nope"/);
});

// SPEC 11.6: features the sample letters do not use still need a test.
const extra = (spec: string) => (f: SourceFile[]) => [...f, { path: "flavors/extra.yaml", text: spec }];
test("useGlyph takes structure and params from another glyph but keeps the name", () => {
  let files = extra(`apiVersion: typemason/v1alpha1
kind: Flavor
metadata: { name: extra }
spec:
  type: Style
  rules:
    - { selector: { matchNames: [o] }, useGlyph: n }
`)(sample());
  files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, extra]");
  const r = core.resolveGlyph(bound(files), "o", "regular");
  assert.equal(r.merged!.glyph, "o");
  assert.equal(r.merged!.structure, "n");
  near(r.values!.params.width?.v, 509.6, "n's width");
});
test("part swapping is recorded by role", () => {
  let files = extra(`apiVersion: typemason/v1alpha1
kind: Flavor
metadata: { name: extra }
spec:
  type: Style
  parts: { ring: ring }
`)(sample());
  files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, extra]");
  assert.deepEqual(core.resolveGlyph(bound(files), "o", "regular").merged!.parts, { ring: "ring" });
});
test("filters merge by name and keep their position; adjusting keeps prev", () => {
  let files = edit(sample(), "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, soft]");
  files = edit(files, "flavors/bold.yaml", "join_thin: 0.5", "join_thin: 0.5\n  filters: [{ name: corners, with: { radius: prev * 2 } }]");
  const r = core.resolveGlyph(bound(files), "n", "bold");
  assert.deepEqual(r.diagnostics.map(format), []);
  near(r.values!.filters.corners?.radius?.v, 0.4 * 150.8, "radius");
  assert.deepEqual(r.merged!.filters.map((f: any) => f.name), ["corners"]);
});
