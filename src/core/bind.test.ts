// Independent tests for issue #11: the bind stage (laws L2, L3, L4, rulings 1 to 14, owner decisions, misreadings M1 to M6).
// Written from the issue, its rulings and owner decisions, SPEC.md, the schema, fixtures/ and the sample YAML.
// Expected values come from those documents, the `yaml` package's positions, or hand counts in the comments.
// Location law L1 and the format are in spans.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";

// ---------------------------------------------------------------- the API as the tests expect it (see the report)
interface Span { file: string; line: number; col: number; endLine: number; endCol: number }
interface Diag { severity: "error" | "warning"; span: Span; doc: string; path: string; text: string; message: string }
type Bound = { readonly font: string };
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: Bound; diagnostics: Diag[] };
  bindAll(project: object): { results: { font: string; bound?: Bound }[]; diagnostics: Diag[] };
  merge(bound: unknown, glyph: string, master: string): { merged?: any; diagnostics: Diag[] };
  resolveGlyph(bound: unknown, glyph: string, master: string): { merged?: any; values?: any; diagnostics: Diag[] };
  resolve(bound: unknown, merged: unknown, upm?: number): { values?: any; diagnostics: Diag[] };
  explain(bound: unknown, glyph: string, value: string, master: string): { ok: boolean; text: string };
  format(d: Diag): string;
  NotBoundError: new (...a: any[]) => Error;
}
const core = raw as unknown as Core;

// ---------------------------------------------------------------- helpers
type F = { path: string; text: string };
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FONT = "first-slice";
const GLYPHS = [".notdef", "space", "H", "O", "a", "e", "n", "o", "s", "v"];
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
const warningsOf = (ds: Diag[]) => ds.filter((d) => d.severity === "warning");
const show = (ds: Diag[]) => ds.map((d) => core.format(d)).join("\n");

/** load + bind one Font; the diagnostics are load's followed by bind's. */
function bindFiles(files: F[], font = FONT) {
  const l = core.load(files, SCHEMA);
  if (!l.project) return { project: undefined, bound: undefined, diags: l.diagnostics, loadDiags: l.diagnostics, bindDiags: [] as Diag[] };
  const b = core.bind(l.project, font);
  return { project: l.project, bound: b.bound, diags: [...l.diagnostics, ...b.diagnostics], loadDiags: l.diagnostics, bindDiags: b.diagnostics };
}
const sampleBound = () => {
  const r = bindFiles(SAMPLE);
  assert.deepEqual(errorsOf(r.diags), [], "the sample must bind");
  assert.ok(r.bound, "the sample binds to a Bound");
  return { ...r, bound: r.bound!, project: r.project! };
};

// -- where does a (line, col) land in the file text? (same oracle as spans.test.ts)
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
const sameStr = (want: string | RegExp | undefined, got: string) => want === undefined || (typeof want === "string" ? got === want : want.test(got));

// ---------------------------------------------------------------- tiny hand-countable projects
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
// documents made with hdr have lines: 1 apiVersion, 2 kind, 3 metadata, 4 "spec:", so the body starts on line 5
const VM = { path: "t/flavors/vm.yaml", text: hdr("Flavor", "vm") + "  type: Style\n  tokens:\n    x_height: 0.5 * upm\n    cap_height: 0.7 * upm\n    ascender: 0.75 * upm\n    descender: -0.2 * upm\n    line_gap: 0 * upm\n" };
const NOTDEF = { path: "t/glyphs/notdef.yaml", text: hdr("Glyph", ".notdef") + "  use: []\n  advance: 0.5 * upm\n" };
const flavorDoc = (name: string, body: string) => ({ path: `t/flavors/${name}.yaml`, text: hdr("Flavor", name) + body });
const fontDoc = (name: string, layers: string[], masters: { name: string; layers: string[] }[], glyphs = [".notdef"]) => ({
  path: `t/fonts/${name}.yaml`,
  text: hdr("Font", name) + `  family: ${name}\n  version: "0.001"\n  upm: 1000\n  layers: [${layers.join(", ")}]\n  glyphs: [${glyphs.join(", ")}]\n  defaultMaster: ${masters[0]!.name}\n  masters:\n` +
    masters.map((m) => `    - { name: ${m.name}, location: {}, layers: [${m.layers.join(", ")}] }\n`).join(""),
});
const mini = (flavors: F[], font: F): F[] => [VM, NOTDEF, ...flavors, font];

// ================================================================ the sample binds
test("the sample font binds: a Bound exists and there are no errors", () => {
  const r = bindFiles(SAMPLE);
  assert.deepEqual(errorsOf(r.diags), [], show(errorsOf(r.diags)));
  assert.ok(r.bound);
  assert.equal(r.bound.font, FONT);
});

// ================================================================ L2: nothing runs unbound
function notBound(fn: () => unknown, what: string) {
  assert.throws(fn, (e: unknown) => e instanceof Error && e.name === "NotBoundError" && e instanceof core.NotBoundError, `${what} must throw NotBoundError`);
}
test("L2: merge, resolveGlyph, explain and resolve throw NotBoundError for an unbound Project", () => {
  const { project, bound } = sampleBound();
  const merged = core.merge(bound, "n", "regular").merged;
  assert.ok(merged);
  notBound(() => core.merge(project, "n", "regular"), "merge(project)");
  notBound(() => core.resolveGlyph(project, "n", "regular"), "resolveGlyph(project)");
  notBound(() => core.explain(project, "n", "stem", "regular"), "explain(project)");
  notBound(() => core.resolve(project, merged, 1000), "resolve(project)");
  // the old signatures, with the font name, must not run either
  notBound(() => (core.merge as any)(project, FONT, "n", "regular"), "merge(project, font, ...)");
  notBound(() => (core.resolveGlyph as any)(project, FONT, "n", "regular"), "resolveGlyph(project, font, ...)");
  notBound(() => (core.explain as any)(project, FONT, "n", "stem", "regular"), "explain(project, font, ...)");
});
test("L2 (M3): a forged or copied Bound is rejected", () => {
  const { project, bound } = sampleBound();
  const merged = core.merge(bound, "n", "regular").merged;
  const forged: [string, unknown][] = [
    ["a plain object with a __bound key", { __bound: true }],
    ["a project spread with a __bound key", { ...(project as object), __bound: true }],
    ["the Bound spread into a new object", { ...bound }],
    ["the Bound's property descriptors copied", Object.defineProperties({}, Object.getOwnPropertyDescriptors(bound))],
    ["an object inheriting from the Bound", Object.create(bound)],
    ["a Proxy around the Bound", new Proxy(bound, {})],
    ["undefined", undefined],
    ["null", null],
    ["the font name", FONT],
    ["an empty object", {}],
  ];
  try { forged.push(["a structuredClone of the Bound", structuredClone(bound)]); } catch { /* functions in a Bound cannot be cloned: then it cannot be forged this way */ }
  try { forged.push(["a JSON round trip of the Bound", JSON.parse(JSON.stringify(bound))]); } catch { /* not serialisable: then it cannot be forged this way */ }
  for (const [what, x] of nonEmpty(forged, "forgeries")) {
    notBound(() => core.merge(x, "n", "regular"), `merge(${what})`);
    notBound(() => core.resolveGlyph(x, "n", "regular"), `resolveGlyph(${what})`);
    notBound(() => core.explain(x, "n", "stem", "regular"), `explain(${what})`);
    notBound(() => core.resolve(x, merged, 1000), `resolve(${what})`);
  }
  // the real one works
  assert.doesNotThrow(() => core.merge(bound, "n", "regular"));
  assert.doesNotThrow(() => core.resolveGlyph(bound, "n", "regular"));
  assert.doesNotThrow(() => core.explain(bound, "n", "stem", "regular"));
});
test("L2: a failed bind gives no Bound, so there is nothing to run", () => {
  const files = edit(SAMPLE, "glyphs/o.yaml", "1.07 * x_height", "1.07 * x_hieght");
  const r = bindFiles(files);
  assert.equal(r.bound, undefined);
  assert.ok(errorsOf(r.diags).length >= 1);
});
function reachable(root: unknown): { seen: Set<object>; bad: string[] } {
  const seen = new Set<object>(), bad: string[] = [];
  const walk = (o: unknown, path: string) => {
    if (o === null || (typeof o !== "object" && typeof o !== "function") || seen.has(o as object)) return;
    seen.add(o as object);
    if (o instanceof Map || o instanceof Set) bad.push(`${path} is a ${o.constructor.name}: it cannot be frozen, so the Bound must hold plain objects`);
    else if (!Object.isFrozen(o)) bad.push(`${path} is not frozen`);
    for (const k of Reflect.ownKeys(o as object)) walk((o as any)[k], `${path}.${String(k)}`);
  };
  walk(root, "bound");
  return { seen, bad };
}
test("L2: the Bound is deep-frozen", () => {
  const { bound } = sampleBound();
  const { seen, bad } = reachable(bound);
  assert.ok(seen.size > 50, `a Bound for ten glyphs must hold many objects (found ${seen.size})`);
  assert.deepEqual(bad.slice(0, 5), []);
  assert.throws(() => { (bound as any).font = "other"; }, TypeError);
  assert.throws(() => { (bound as any).added = 1; }, TypeError);
});
test("L2: changing the source Project after bind cannot change what the Bound produces", () => {
  const { project, bound } = sampleBound();
  const run = () => JSON.stringify(GLYPHS.flatMap((g) => MASTERS.map((m) => core.resolveGlyph(bound, g, m))));
  const before = run();
  // overwrite every string and number in everything reachable from the project that is not frozen
  const seen = new Set<unknown>();
  const scribble = (o: any) => {
    if (o === null || typeof o !== "object" || seen.has(o)) return;
    seen.add(o);
    const entries: [unknown, unknown][] = o instanceof Map ? [...o.entries()] : o instanceof Set ? [...o].map((v) => [v, v]) : Reflect.ownKeys(o).map((k) => [k, o[k]]);
    for (const [k, v] of entries) {
      if (typeof v === "string" || typeof v === "number") { try { if (!(o instanceof Map) && !(o instanceof Set)) o[k as any] = typeof v === "string" ? "scribbled" : -1; } catch { /* frozen: fine */ } }
      else scribble(v);
    }
  };
  scribble(project);
  assert.ok(seen.size > 10, "the project had content to change");
  assert.equal(run(), before, "the Bound is a copy: it does not share structure with the Project");
});

// Added by the arbiter after a mutation survived: bind without a copy froze the caller's own Project.
test("L2: bind leaves the caller's Project alone: it stays unfrozen and shares no object with the Bound", () => {
  const { project, bound } = sampleBound();
  const inBound = reachable(bound).seen;
  const mine = new Set<unknown>();
  const walk = (o: any) => {
    if (o === null || typeof o !== "object" || mine.has(o)) return;
    mine.add(o);
    for (const k of Reflect.ownKeys(o)) walk(o[k]);
  };
  walk(project);
  assert.ok(mine.size > 10, "the project had content");
  const frozen = [...mine].filter((o) => Object.isFrozen(o));
  assert.deepEqual(frozen.length, 0, "bind froze " + frozen.length + " objects of the caller's Project");
  const shared = [...mine].filter((o) => inBound.has(o as object));
  assert.deepEqual(shared.length, 0, "the Bound shares " + shared.length + " objects with the Project");
});

// ================================================================ L3 (limited): bind reports it, resolve is never reached
interface Exp { file: string | RegExp; doc: string | RegExp; path?: string | RegExp; slice?: string; msg?: string | RegExp }
interface Mut { name: string; edits?: [string, string, string][]; flavor?: { name: string; yaml: string }; layers?: string; extraFiles?: F[]; expect: Exp[] }
const swapTo = (rest: string) => `  type: Style\n${rest}\n`;
const BOLD_RULE_V = "      params: { spread: prev * 1.12 }";
const MUTS: Mut[] = [
  // ---- names
  { name: "unknown name in a glyph param", edits: [["glyphs/o.yaml", "1.07 * x_height", "1.07 * x_hieght"]],
    expect: [{ file: "glyphs/o.yaml", doc: "Glyph/o", path: "spec.params.width", slice: "1.07 * x_hieght", msg: 'unknown name "x_hieght"' }] },
  { name: "unknown name in a flavor token", edits: [["flavors/base.yaml", "stem: 0.168 * x_height", "stem: 0.168 * x_hieght"]],
    expect: [{ file: "flavors/base.yaml", doc: "Flavor/base", path: "spec.tokens.stem", slice: "0.168 * x_hieght", msg: 'unknown name "x_hieght"' }] },
  { name: "unknown name in a Glyph advance", edits: [["glyphs/space.yaml", "advance: 0.5 * x_height", "advance: 0.5 * x_heigth"]],
    expect: [{ file: "glyphs/space.yaml", doc: "Glyph/space", path: "spec.advance", slice: "0.5 * x_heigth" }] },
  { name: "unknown name in a use[].at", edits: [["glyphs/H_.yaml", "at: [width - stem, 0]", "at: [width - stemm, 0]"]],
    expect: [{ file: "glyphs/H_.yaml", doc: "Glyph/H", path: "spec.use[1].at[0]", slice: "width - stemm" }] },
  { name: "unknown id.port.field in an expression", edits: [["glyphs/H_.yaml", "at: [width - stem, 0]", "at: [left.base_left.z, 0]"]],
    expect: [{ file: "glyphs/H_.yaml", doc: "Glyph/H", path: "spec.use[1].at[0]", slice: "left.base_left.z", msg: /left\.base_left\.z/ }] },
  { name: "a port of an instance defined later", edits: [["glyphs/H_.yaml", "{ id: left, part: stem, with: { height: cap_height } }", "{ id: left, part: stem, with: { height: cap_height }, at: [right.base_left.x, 0] }"]],
    expect: [{ file: "glyphs/H_.yaml", doc: "Glyph/H", path: "spec.use[0].at[0]", slice: "right.base_left.x" }] },
  { name: "unknown name in a Part port", edits: [["parts/parts.yaml", "right:  { at: [width, height / 2] }", "right:  { at: [widthh, height / 2] }"]],
    expect: [{ file: "parts/parts.yaml", doc: "Part/ring", path: "spec.ports.right.at[0]", slice: "widthh" }] },
  { name: "unknown name in a Part param default", edits: [["parts/parts.yaml", "height: { type: length, default: x_height }", "height: { type: length, default: x_heigth }"]],
    expect: [{ file: "parts/parts.yaml", doc: "Part/stem", path: "spec.params.height.default", slice: "x_heigth" }] },
  // ---- units (tokens, params, sides, filter args)
  { name: "unit error: length plus ratio in a param", edits: [["glyphs/o.yaml", "1.07 * x_height", "x_height + 10"]],
    expect: [{ file: "glyphs/o.yaml", doc: "Glyph/o", path: "spec.params.width", slice: "x_height + 10", msg: /must be the same type/ }] },
  { name: "unit error: a ratio side", edits: [["flavors/base.yaml", "straight: 0.17 * x_height", "straight: 0.17"]],
    expect: [{ file: "flavors/base.yaml", doc: "Flavor/base", path: "spec.sides.straight", slice: "0.17", msg: /side "straight" must be a length/ }] },
  { name: "unit error: a ratio where a filter wants a length", layers: "[base, grotesque, soft]", edits: [["flavors/soft.yaml", "radius: 0.2 * stem", "radius: 0.2"]],
    expect: [{ file: "flavors/soft.yaml", doc: "Flavor/soft", path: "spec.filters[0].with.radius", slice: "0.2" }] },
  // ---- shadowing and cycles
  { name: "a glyph param that hides a token", edits: [["glyphs/o.yaml", "params: { width: 1.07 * x_height }", "params: { stem: 1.07 * x_height }"]],
    expect: [{ file: "glyphs/o.yaml", doc: "Glyph/o", msg: 'param "stem" hides the token' }] },
  { name: "a part param that hides a token", edits: [["parts/parts.yaml", "side:   { type: length, default: stem }", "stem:   { type: length, default: x_height }"]],
    expect: [{ file: "parts/parts.yaml", doc: "Part/ring", msg: /hides the token/ }] },
  { name: "a filter param that hides a token", layers: "[base, grotesque, soft]", edits: [["filters/filters.yaml", "radius: { type: length }", "stem: { type: length }"]],
    expect: [{ file: "filters/filters.yaml", doc: "Filter/round_corners", msg: /hides the token/ }] },
  { name: "a cycle among tokens", edits: [["flavors/base.yaml", "stem: 0.168 * x_height", "stem: hairline"]],
    expect: [{ file: "flavors/base.yaml", doc: "Flavor/base", msg: /cycle: (stem → hairline → stem|hairline → stem → hairline)/ }] },
  // ---- prev
  { name: "prev with nothing below, in a master layer", edits: [["flavors/bold.yaml", "join_thin: 0.5", "join_thin: 0.5\n    overshoot2: prev * 2"]],
    expect: [{ file: "flavors/bold.yaml", doc: "Flavor/bold", path: "spec.tokens.overshoot2", slice: "prev * 2", msg: 'uses prev, but nothing earlier sets "overshoot2"' }] },
  { name: "prev with nothing below, in the first layer", edits: [["flavors/base.yaml", "join_thin: 0.62", "join_thin: 0.62\n    brandnew: prev + 1"]],
    expect: [{ file: "flavors/base.yaml", doc: "Flavor/base", path: "spec.tokens.brandnew", slice: "prev + 1", msg: /nothing earlier sets "brandnew"/ }] },
  { name: "prev with nothing below, in a rule token", edits: [["flavors/grotesque.yaml", "tokens: { stem: prev * 1.08 }", "tokens: { fresh: prev * 1.08 }"]],
    expect: [{ file: "flavors/grotesque.yaml", doc: "Flavor/grotesque", path: "spec.rules[0].tokens.fresh", slice: "prev * 1.08" }] },
  { name: "prev with nothing below, in a side", edits: [["flavors/bold.yaml", "straight: prev * 0.8", "straight: prev * 0.8\n    brand: prev * 2"]],
    expect: [{ file: "flavors/bold.yaml", doc: "Flavor/bold", path: "spec.sides.brand", slice: "prev * 2" }] },
  // ---- references
  { name: "a missing Part", edits: [["glyphs/n.yaml", "part: shoulder", "part: shoulderr"]],
    expect: [{ file: "glyphs/n.yaml", doc: "Glyph/n", path: "spec.use[1].part", slice: "shoulderr" }] },
  { name: "a missing Flavor in the font's layers", edits: [["fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesqe]"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: "spec.layers[1]", slice: "grotesqe" }] },
  { name: "a missing Flavor in a master's layers", edits: [["fonts/first-slice.yaml", "layers: [bold] }", "layers: [bolld] }"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: "spec.masters[1].layers[0]", slice: "bolld" }] },
  { name: "a missing Glyph in the font's list", edits: [["fonts/first-slice.yaml", ", s, v]", ", s, vv]"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: "spec.glyphs[9]", slice: "vv" }] },
  { name: "a useGlyph target that does not exist", flavor: { name: "extra", yaml: swapTo("  rules:\n    - { selector: { matchNames: [o] }, useGlyph: nowhere }") },
    expect: [{ file: "flavors/extra.yaml", doc: "Flavor/extra", path: "spec.rules[0].useGlyph", slice: "nowhere" }] },
  { name: "a part swap to a Part that does not exist", flavor: { name: "extra", yaml: swapTo("  parts: { ring: ringg }") },
    expect: [{ file: "flavors/extra.yaml", doc: "Flavor/extra", path: "spec.parts.ring", slice: "ringg" }] },
  { name: "a part swap of a role that is not a Part", flavor: { name: "extra", yaml: swapTo("  parts: { ringg: ring }") },
    expect: [{ file: "flavors/extra.yaml", doc: "Flavor/extra", path: /^spec\.parts/ }] },
  { name: "a swapped Part that lacks a param the glyph passes (SPEC 3)", flavor: { name: "extra", yaml: swapTo("  parts: { ring: stem }") },
    expect: [{ file: /flavors\/extra\.yaml|glyphs\/(o|O_)\.yaml/, doc: /^(Flavor\/extra|Glyph\/(o|O))$/, msg: /stem/ }] },
  { name: "a swapped Part that lacks a port the glyph uses (SPEC 3)",
    extraFiles: [
      { path: "glyphs/zring.yaml", text: hdr("Glyph", "zring") + "  params: { w: x_height }\n  use:\n    - { id: r, part: ring, with: { width: w } }\n    - { id: t, part: crossbar, attach: { start: r.right } }\n  spacing: { left: straight, right: straight }\n" },
      { path: "parts/ring2.yaml", text: hdr("Part", "ring2") + "  params:\n    width: { type: length }\n    height: { type: length, default: x_height }\n    side: { type: length, default: stem }\n    cap: { type: length, default: hairline }\n  ring: { width: width, height: height, side: side, cap: cap }\n  ports:\n    left: { at: [0, height / 2] }\n" },
    ],
    edits: [["fonts/first-slice.yaml", ", s, v]", ", s, v, zring]"]],
    flavor: { name: "extra", yaml: swapTo("  parts: { ring: ring2 }") },
    expect: [{ file: /flavors\/extra\.yaml|glyphs\/zring\.yaml/, doc: /^(Flavor\/extra|Glyph\/zring)$/, msg: /right/ }] },
  { name: "a missing Filter", layers: "[base, grotesque, soft]", edits: [["flavors/soft.yaml", "use: round_corners", "use: round_cornerz"]],
    expect: [{ file: "flavors/soft.yaml", doc: "Flavor/soft", path: "spec.filters[0].use", slice: "round_cornerz" }] },
  { name: "a defaultMaster that names no master", edits: [["fonts/first-slice.yaml", "defaultMaster: regular", "defaultMaster: regularr"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: "spec.defaultMaster", slice: "regularr" }] },
  // ---- uses, ports, parts' params
  { name: "a duplicate use id", edits: [["glyphs/n.yaml", "{ id: arch,", "{ id: left,"]],
    expect: [{ file: "glyphs/n.yaml", doc: "Glyph/n", path: "spec.use[1].id", slice: "left" }] },
  { name: "a required part param that is not given", edits: [["glyphs/o.yaml", "with: { width: width }, ", ""]],
    expect: [{ file: "glyphs/o.yaml", doc: "Glyph/o", path: /^spec\.use\[0\]/, msg: /width/ }] },
  { name: "a with key the part does not have", edits: [["glyphs/n.yaml", "with: { span: width - stem }", "with: { spann: width - stem }"]],
    expect: [{ file: "glyphs/n.yaml", doc: "Glyph/n", path: /^spec\.use\[1\]\.with/, msg: /spann/ }] },
  { name: "an attach to a port the part itself does not have", edits: [["glyphs/n.yaml", "attach: { base: left.base_right }", "attach: { bas: left.base_right }"]],
    expect: [{ file: "glyphs/n.yaml", doc: "Glyph/n", path: /^spec\.use\[1\]\.attach/, msg: /bas/ }] },
  { name: "an attach to a port the target does not have", edits: [["glyphs/n.yaml", "left.base_right", "left.bse_right"]],
    expect: [{ file: "glyphs/n.yaml", doc: "Glyph/n", path: "spec.use[1].attach.base", slice: "left.bse_right", msg: '"left" has no port "bse_right"' }] },
  { name: "an attach to an instance defined later", edits: [["glyphs/n.yaml", "{ id: left, part: stem }", "{ id: left, part: stem, attach: { base_left: arch.base } }"]],
    expect: [{ file: "glyphs/n.yaml", doc: "Glyph/n", path: "spec.use[0].attach.base_left", slice: "arch.base", msg: /earlier/ }] },
  { name: "a two-ended attach on a part that is not a line or curve",
    edits: [["glyphs/O_.yaml", "at: [0, 0 - overshoot] }", "at: [0, 0 - overshoot] }\n    - { id: ring2, part: ring, with: { width: width }, attach: { left: ring.left, right: ring.right } }"]],
    expect: [{ file: "glyphs/O_.yaml", doc: "Glyph/O", path: /^spec\.use\[1\]/ }] },
  { name: "a spacing side no flavor defines", edits: [["glyphs/n.yaml", "right: arch }", "right: archh }"]],
    expect: [{ file: "glyphs/n.yaml", doc: "Glyph/n", path: "spec.spacing.right", slice: "archh" }] },
  { name: "a part's curve.knots that names no knots param", edits: [["parts/parts.yaml", "curve: { knots: knots,", "curve: { knots: knotz,"]],
    expect: [{ file: "parts/parts.yaml", doc: "Part/spline", path: "spec.curve.knots", slice: "knotz" }] },
  { name: "a smooth join where neither port has a dir (owner decision)", edits: [["glyphs/n.yaml", "attach: { base: left.base_right } }", "attach: { base: left.base_right }, join: smooth }"]],
    expect: [{ file: "glyphs/n.yaml", doc: "Glyph/n", path: /^spec\.use\[1\]\.(join|attach)/, msg: /dir/ }] },
  // ---- filters
  { name: "a filter adjusted before any layer adds it", layers: "[base, grotesque, soft]", edits: [["flavors/soft.yaml", "use: round_corners, ", ""]],
    expect: [{ file: "flavors/soft.yaml", doc: "Flavor/soft", msg: 'adjusts filter "corners", which no earlier layer adds' }] },
  { name: "a filter added twice", layers: "[base, grotesque, soft, extra]", flavor: { name: "extra", yaml: swapTo("  filters: [{ name: corners, use: round_corners, with: { radius: 0.1 * stem } }]") },
    expect: [{ file: "flavors/extra.yaml", doc: "Flavor/extra", path: /^spec\.filters\[0\]/, msg: /corners/ }] },
  { name: "a required filter param that is not given", layers: "[base, grotesque, soft]", edits: [["flavors/soft.yaml", "with: { radius: 0.2 * stem }", "with: {}"]],
    expect: [{ file: "flavors/soft.yaml", doc: "Flavor/soft", path: /^spec\.filters\[0\]/, msg: /radius/ }] },
  { name: "a filter param the filter does not have", layers: "[base, grotesque, soft]", edits: [["flavors/soft.yaml", "radius:", "radios:"]],
    expect: [{ file: "flavors/soft.yaml", doc: "Flavor/soft", msg: 'round_corners has no param "radios"' }] },
  { name: "an adjustment that names a param the filter does not have", layers: "[base, grotesque, soft]", edits: [["flavors/bold.yaml", "join_thin: 0.5", "join_thin: 0.5\n  filters: [{ name: corners, with: { radiu: 0.1 * stem } }]"]],
    expect: [{ file: "flavors/bold.yaml", doc: "Flavor/bold", path: /^spec\.filters\[0\]/, msg: /radiu/ }] },
  // ---- rules and flavors
  { name: "a rule that matches no glyph", edits: [["flavors/bold.yaml", "matchNames: [v]", "matchNames: [vv]"]],
    expect: [{ file: "flavors/bold.yaml", doc: "Flavor/bold", path: /^spec\.rules\[2\]/ }] },
  { name: "a rule param the glyph never declares (owner decision)", edits: [["flavors/bold.yaml", "spread: prev * 1.12", "sprad: prev * 1.12"]],
    expect: [{ file: "flavors/bold.yaml", doc: "Flavor/bold", path: "spec.rules[2].params.sprad", slice: "prev * 1.12", msg: 'sets "sprad"' }] },
  { name: "a rule param that only some selected glyphs declare (owner decision)", flavor: { name: "extra", yaml: swapTo("  rules:\n    - { selector: { matchNames: [e, n] }, params: { aperture: 0.3 } }") },
    expect: [{ file: "flavors/extra.yaml", doc: "Flavor/extra", path: "spec.rules[0].params.aperture", msg: /aperture/ }] },
  { name: "a Tuning flavor that swaps parts", edits: [["flavors/bold.yaml", "type: Tuning", "type: Tuning\n  parts: { stem: ring }"]],
    expect: [{ file: "flavors/bold.yaml", doc: "Flavor/bold", msg: "can only change numbers" }] },
  { name: "a Tuning flavor that uses useGlyph", edits: [["flavors/bold.yaml", BOLD_RULE_V, BOLD_RULE_V + "\n    - { selector: { matchNames: [o] }, useGlyph: n }"]],
    expect: [{ file: "flavors/bold.yaml", doc: "Flavor/bold", msg: "can only change numbers" }] },
  { name: "a Tuning flavor that adds a filter", edits: [["flavors/bold.yaml", "type: Tuning", "type: Tuning\n  filters: [{ name: c, use: slant, with: { angle: 9 } }]"]],
    expect: [{ file: "flavors/bold.yaml", doc: "Flavor/bold", msg: "can only change numbers" }] },
  { name: "a master that uses a Style flavor", edits: [["fonts/first-slice.yaml", "layers: [bold] }", "layers: [grotesque] }"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: /^spec\.masters\[1\]/, msg: "masters may only use Tuning flavors" }] },
  // ---- the Font
  { name: ".notdef is not first", edits: [["fonts/first-slice.yaml", "[.notdef, space,", "[space, .notdef,"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: /^spec\.glyphs/, msg: /\.notdef/ }] },
  { name: "two glyphs claim one unicode", edits: [["glyphs/o.yaml", "unicodes: [U+006F]", "unicodes: [U+006E]"]],
    expect: [{ file: /fonts\/first-slice\.yaml|glyphs\/(n|o)\.yaml/, doc: /^(Font\/first-slice|Glyph\/(n|o))$/, msg: /U\+006E/ }] },
  { name: "an axis whose default is outside its range", edits: [["fonts/first-slice.yaml", "default: 400, max: 700 }", "default: 800, max: 700 }"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: /^spec\.axes/, msg: /wght/ }] },
  { name: "a master with no location for an axis", edits: [["fonts/first-slice.yaml", "location: { wght: 400, wdth: 100 }, layers: [] }", "location: { wght: 400 }, layers: [] }"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: /^spec\.masters\[0\]/, msg: /wdth/ }] },
  { name: "a master on an undeclared axis", edits: [["fonts/first-slice.yaml", "{ wght: 700, wdth: 100 }, layers: [bold] }", "{ wght: 700, wdth: 100, opsz: 5 }, layers: [bold] }"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: /^spec\.masters\[1\]/, msg: /opsz/ }] },
  { name: "a master outside the axis range", edits: [["fonts/first-slice.yaml", "wght: 700, wdth: 100 }, layers", "wght: 900, wdth: 100 }, layers"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: /^spec\.masters\[1\]/, msg: "outside the wght range" }] },
  { name: "an instance outside the axis range", edits: [["fonts/first-slice.yaml", "{ name: Bold, location: { wght: 700, wdth: 100 } }", "{ name: Bold, location: { wght: 750, wdth: 100 } }"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: /^spec\.instances\[1\]/, msg: /outside the wght range/ }] },
  { name: "a defaultMaster that is not at every axis default", edits: [["fonts/first-slice.yaml", "defaultMaster: regular", "defaultMaster: bold"]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: /^spec\.(defaultMaster|masters)/, msg: /wght/ }] },
  { name: "a required token that no layer defines (points at the font's layers)", edits: [["flavors/base.yaml", "    ascender: 1.46 * x_height\n", ""]],
    expect: [{ file: "fonts/first-slice.yaml", doc: "Font/first-slice", path: "spec.layers", slice: "[base, grotesque]", msg: /ascender/ }] },
  // ---- schema and duplicates
  { name: "a document of an unknown kind (schema)", edits: [["glyphs/n.yaml", "kind: Glyph", "kind: Glif"]],
    expect: [{ file: "glyphs/n.yaml", doc: /^Glif\/n$/, slice: "Glif", msg: "must be equal to one of the allowed values" }] },
  { name: "the same kind and name defined twice", extraFiles: [{ path: "glyphs/n2.yaml", text: SAMPLE.find((f) => f.path === "glyphs/n.yaml")!.text }],
    expect: [{ file: /^glyphs\/n2?\.yaml$/, doc: "Glyph/n", msg: /n2?\.yaml/ }] },
];
test("control for the port-swap case: the extra glyph and Part bind cleanly until the swap is applied", () => {
  const m = MUTS.find((x) => x.name.startsWith("a swapped Part that lacks a port"))!;
  const files = build({ ...m, flavor: undefined, layers: undefined });
  const r = bindFiles(files);
  assert.deepEqual(errorsOf(r.diags), [], show(errorsOf(r.diags)));
  assert.ok(r.bound);
});
function build(m: Mut): F[] {
  let files = [...SAMPLE, ...(m.extraFiles ?? [])];
  for (const [f, a, b] of m.edits ?? []) files = edit(files, f, a, b);
  if (m.flavor) files = [...files, { path: `flavors/${m.flavor.name}.yaml`, text: hdr("Flavor", m.flavor.name) + m.flavor.yaml }];
  const layers = m.layers ?? (m.flavor ? "[base, grotesque, extra]" : undefined);
  if (layers) files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", `layers: ${layers}`);
  return files;
}
const cmp = (a: Diag, b: Diag): number =>
  (a.span.file < b.span.file ? -1 : a.span.file > b.span.file ? 1 : 0) || a.span.line - b.span.line || a.span.col - b.span.col || (a.message < b.message ? -1 : a.message > b.message ? 1 : 0);

for (const m of nonEmpty(MUTS, "mutations"))
  test(`L3: ${m.name}: bind reports it at the right place, no Bound exists, and resolve is never reached for any glyph or master`, () => {
    const files = build(m);
    const r = bindFiles(files);
    const errs = errorsOf(r.diags);
    assert.ok(errs.length >= 1, "bind must report an error");
    assert.equal(r.bound, undefined, "a Bound exists only when there are no errors");
    for (const e of m.expect) {
      const hit = errs.find((d) =>
        sameStr(e.file, d.span.file) && sameStr(e.doc, d.doc) && sameStr(e.path, d.path) &&
        (e.slice === undefined || sliceOf(files, d) === e.slice) && (e.msg === undefined || (typeof e.msg === "string" ? core.format(d).includes(e.msg) : e.msg.test(core.format(d)))));
      assert.ok(hit, `no error matching ${JSON.stringify({ ...e, file: String(e.file), doc: String(e.doc), path: String(e.path), msg: String(e.msg) })} among:\n${show(errs)}`);
    }
    // every diagnostic is sorted (L4) and every error has all its fields
    const sorted = [...r.bindDiags].sort(cmp);
    assert.deepEqual(r.bindDiags.map((d) => core.format(d)), sorted.map((d) => core.format(d)), "L4: bind's diagnostics come out sorted");
    for (const d of errs) assert.ok(d.message.length > 0 && d.doc.length > 0 && d.span.line >= 1, core.format(d));
    // resolve cannot be reached: the only things to hand it are unbound
    if (r.project) for (const g of GLYPHS) for (const mm of MASTERS)
      notBound(() => core.resolveGlyph(r.project, g, mm), `resolveGlyph(${g}, ${mm}) on an unbound project`);
  });

test("L3: a bound sample never gives a name, port, unit or cycle problem from resolve (all 40 glyph-master pairs)", () => {
  const { bound } = sampleBound();
  let pairs = 0;
  for (const g of GLYPHS) for (const m of MASTERS) {
    const r = core.resolveGlyph(bound, g, m);
    assert.deepEqual(r.diagnostics, [], `${g}/${m}: ${show(r.diagnostics)}`);
    assert.ok(r.values && r.merged, `${g}/${m} resolves`);
    pairs++;
  }
  assert.equal(pairs, 40);
});
test("L3: what stays in resolve is value-dependent (division by zero), and bind lets it through", () => {
  const files = mini([flavorDoc("z", "  type: Style\n  tokens:\n    zero_r: 0\n    ratio_a: 1 / zero_r\n")], fontDoc("f", ["vm", "z"], [{ name: "m", layers: [] }]));
  const r = bindFiles(files, "f");
  assert.deepEqual(errorsOf(r.diags), []);
  assert.ok(r.bound);
  const out = core.resolveGlyph(r.bound, ".notdef", "m");
  const errs = errorsOf(out.diagnostics);
  assert.ok(errs.length >= 1, "resolve reports the division by zero");
  assert.match(show(errs), /zero|divi/i);
});

// ================================================================ ruling 5 and misreadings M2, M5, M6
test("M2: units are typed per (glyph, master), not once per document: an error that only one master's stack produces is found", () => {
  // F says t: 2 (ratio) and u: t + 1 (fine for a ratio). Master m2 stacks X, which replaces t with a length,
  // so in m2 "t + 1" is a length plus a ratio. u is in F, line 8: 4 spaces, "u:" is cols 5-6, value at col 8, "t + 1" ends at col 13.
  const F_ = flavorDoc("F", "  type: Style\n  tokens:\n    t: 2\n    u: t + 1\n");
  const X = flavorDoc("X", "  type: Tuning\n  tokens: { t: 0.1 * upm }\n");
  const both = mini([F_, X], fontDoc("f", ["vm", "F"], [{ name: "m1", layers: [] }, { name: "m2", layers: ["X"] }]));
  const r = bindFiles(both, "f");
  assert.equal(r.bound, undefined);
  const d = errorsOf(r.diags).find((x) => x.doc === "Flavor/F" && x.path === "spec.tokens.u");
  assert.ok(d, `no error at Flavor/F spec.tokens.u in:\n${show(r.diags)}`);
  assert.deepEqual(d.span, { file: "t/flavors/F.yaml", line: 8, col: 8, endLine: 8, endCol: 13 });
  assert.equal(d.text, "t + 1");
  // the same font with only master m1 is fine
  const only = mini([F_, X], fontDoc("f", ["vm", "F"], [{ name: "m1", layers: [] }]));
  const ok = bindFiles(only, "f");
  assert.deepEqual(errorsOf(ok.diags), []);
  assert.ok(ok.bound);
});
test("M6 / ruling 5: an error is reported at the lowest layer where it first appears, and the message names the chain", () => {
  // lowlayer: t is a length. midlayer: "prev + 1" adds a ratio to it: the error first appears here (line 7, col 8).
  // toplayer: "prev * 2" is fine on its own, so no error belongs to it, even though prev still carries the problem below.
  const low = flavorDoc("lowlayer", "  type: Style\n  tokens:\n    t: 0.1 * upm\n");
  const mid = flavorDoc("midlayer", "  type: Tuning\n  tokens:\n    t: prev + 1\n");
  const top = flavorDoc("toplayer", "  type: Tuning\n  tokens:\n    t: prev * 2\n");
  const r = bindFiles(mini([low, mid, top], fontDoc("f", ["vm", "lowlayer"], [{ name: "m", layers: ["midlayer", "toplayer"] }])), "f");
  assert.equal(r.bound, undefined);
  const errs = errorsOf(r.diags);
  const d = errs.find((x) => x.doc === "Flavor/midlayer");
  assert.ok(d, `the error belongs to midlayer:\n${show(errs)}`);
  assert.equal(d.path, "spec.tokens.t");
  assert.deepEqual(d.span, { file: "t/flavors/midlayer.yaml", line: 7, col: 8, endLine: 7, endCol: 16 }); // "prev + 1" is 8 characters
  assert.match(d.message, /lowlayer/, "the message names the chain");
  assert.deepEqual(errs.filter((x) => x.doc === "Flavor/toplayer"), [], "the top layer is not blamed for what is below it");
});
test("M6: an error already in the lowest layer is reported there once, not again at each layer above", () => {
  const low = flavorDoc("lowlayer", "  type: Style\n  tokens:\n    t: 0.1 * upm + 1\n");
  const top = flavorDoc("toplayer", "  type: Tuning\n  tokens:\n    t: prev * 2\n");
  const r = bindFiles(mini([low, top], fontDoc("f", ["vm", "lowlayer"], [{ name: "m", layers: ["toplayer"] }])), "f");
  const errs = errorsOf(r.diags);
  assert.ok(errs.some((x) => x.doc === "Flavor/lowlayer" && x.path === "spec.tokens.t"), show(errs));
  assert.deepEqual(errs.filter((x) => x.doc === "Flavor/toplayer"), []);
});
test("M5: a missing token that something uses is reported where it is used, not at the font's layers", () => {
  const files = edit(SAMPLE, "flavors/base.yaml", "    stem: 0.168 * x_height\n", "");
  const errs = errorsOf(bindFiles(files).diags);
  const d = errs.find((x) => x.doc === "Flavor/base" && x.path === "spec.tokens.hairline");
  assert.ok(d, `hairline uses stem, so the error belongs there:\n${show(errs)}`);
  assert.match(d.message, /stem/);
  assert.equal(d.text, "0.81 * stem");
  assert.deepEqual(errs.filter((x) => x.doc === "Font/first-slice" && /stem/.test(x.message)), [], "the font's layers are not blamed for a token that is used");
});
test("ruling 3: a required token no layer defines points at the Font's layers value (hand count: line 9 col 11)", () => {
  // fonts/first-slice.yaml: line 1 comment, 2 apiVersion, 3 kind, 4 metadata, 5 spec, 6 family, 7 version, 8 upm, 9 layers.
  // "  layers: [base, grotesque]": "  layers:" is cols 1-9, a space, so the value starts at col 11 and "[base, grotesque]" is 17 characters.
  const files = edit(SAMPLE, "flavors/base.yaml", "    descender: -0.42 * x_height\n", "");
  const d = errorsOf(bindFiles(files).diags).find((x) => /descender/.test(x.message));
  assert.ok(d, "the missing token is reported");
  assert.deepEqual(d.span, { file: "fonts/first-slice.yaml", line: 9, col: 11, endLine: 9, endCol: 28 });
  assert.equal(d.doc, "Font/first-slice");
  assert.equal(d.path, "spec.layers");
});
test("ruling 5: the same error in every glyph and master is reported once", () => {
  const files = edit(SAMPLE, "glyphs/o.yaml", "1.07 * x_height", "x_height + 10");
  const hits = errorsOf(bindFiles(files).diags).filter((d) => d.doc === "Glyph/o" && d.path === "spec.params.width");
  assert.equal(hits.length, 1, show(hits));
});

// ================================================================ ruling 1, owner decisions: per-Font bind, warnings
test("ruling 1: a bad second Font does not block the first; bind(font) sees only what the font reaches", () => {
  const good = fontDoc("fgood", ["vm"], [{ name: "m", layers: [] }]);
  const bad = fontDoc("fbad", ["vm"], [{ name: "m", layers: [] }], [".notdef", "nope"]);
  const orphan = { path: "t/glyphs/orphan.yaml", text: hdr("Glyph", "orphan") + "  use:\n    - { id: a, part: nowhere }\n  advance: 0.5 * upm\n" };
  const files = [VM, NOTDEF, good, bad, orphan];
  const l = core.load(files, SCHEMA);
  assert.deepEqual(errorsOf(l.diagnostics), []);
  const p = l.project!;
  const g = core.bind(p, "fgood");
  assert.deepEqual(errorsOf(g.diagnostics), [], show(g.diagnostics));
  assert.ok(g.bound, "the good font binds");
  const b = core.bind(p, "fbad");
  assert.equal(b.bound, undefined);
  assert.ok(errorsOf(b.diagnostics).some((d) => d.span.file === "t/fonts/fbad.yaml" && d.doc === "Font/fbad"), show(b.diagnostics));
  // bindAll: every font, plus documents no font reaches
  const all = core.bindAll(p);
  assert.deepEqual(all.results.map((r) => r.font).sort(), ["fbad", "fgood"]);
  assert.ok(all.results.find((r) => r.font === "fgood")!.bound);
  assert.equal(all.results.find((r) => r.font === "fbad")!.bound, undefined);
  const files2 = new Set(errorsOf(all.diagnostics).map((d) => d.span.file));
  assert.ok(files2.has("t/fonts/fbad.yaml"), "bindAll reports the bad font");
  assert.ok(files2.has("t/glyphs/orphan.yaml"), "bindAll reports a document no Font reaches (a missing Part reference)");
  assert.ok(!errorsOf(g.diagnostics).some((d) => d.span.file === "t/glyphs/orphan.yaml"), "bind(font) ignores documents the font does not reach");
});
test("owner decision: warnings alone still give a Bound; the unused Part and Flavor are warnings with a location", () => {
  const r = bindFiles(SAMPLE);
  assert.ok(r.bound, "a Bound exists");
  const warns = warningsOf(r.diags);
  const docs = warns.map((d) => d.doc);
  assert.ok(docs.includes("Part/terminal"), `terminal is used by no glyph: ${docs.join(", ")}`);
  assert.ok(docs.includes("Flavor/soft"), `soft is in no font's layers: ${docs.join(", ")}`);
  const files = SAMPLE;
  for (const [doc, file, word] of [["Part/terminal", "parts/parts.yaml", "terminal"], ["Flavor/soft", "flavors/soft.yaml", "soft"]] as const) {
    const d = warns.find((x) => x.doc === doc)!;
    assert.equal(d.span.file, file);
    assert.ok(sliceOf(files, d).includes(word), `the span of the ${doc} warning covers its name: ${JSON.stringify(sliceOf(files, d))}`);
  }
  for (const used of ["Part/stem", "Part/ring", "Part/shoulder", "Part/crossbar", "Part/spline", "Part/cup", "Part/diagonal", "Flavor/base", "Flavor/grotesque", "Flavor/bold", "Flavor/condensed", "Flavor/bold-condensed"])
    assert.ok(!docs.includes(used), `${used} is used and must not be warned about`);
});
test("owner decision: a Part used only as a swap target counts as used", () => {
  const files = edit([...SAMPLE, { path: "flavors/extra.yaml", text: hdr("Flavor", "extra") + "  type: Style\n  parts: { ring: ring }\n" }], "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, extra]");
  const r = bindFiles(files);
  assert.ok(r.bound, show(r.diags));
  assert.ok(!warningsOf(r.diags).some((d) => d.doc === "Flavor/extra"));
});
test("owner decision: a smooth join needs dir on both ports; one is not enough, two is", () => {
  const glyph = (use: string) => ({ path: "glyphs/zj.yaml", text: hdr("Glyph", "zj") + `  use:\n${use}  spacing: { left: straight, right: straight }\n` });
  const withGlyph = (g: F) => edit([...SAMPLE, g], "fonts/first-slice.yaml", ", s, v]", ", s, v, zj]");
  // crossbar.end has dir 0 and terminal.root has dir 0, so smooth is fine
  const both = glyph("    - { id: a, part: crossbar }\n    - { id: t, part: terminal, with: { weight: hairline }, attach: { root: a.end }, join: smooth }\n");
  const ok = bindFiles(withGlyph(both));
  assert.deepEqual(errorsOf(ok.diags), [], show(errorsOf(ok.diags)));
  assert.ok(ok.bound);
  // stem.top_right has no dir: the join must be rejected even though terminal.root has one
  const one = glyph("    - { id: s1, part: stem }\n    - { id: t, part: terminal, with: { weight: hairline }, attach: { root: s1.top_right }, join: smooth }\n");
  const bad = bindFiles(withGlyph(one));
  assert.equal(bad.bound, undefined);
  assert.ok(errorsOf(bad.diags).some((d) => d.doc === "Glyph/zj" && /dir/.test(d.message)), show(errorsOf(bad.diags)));
  // the same attach with the default join (butt) needs no dir
  const butt = glyph("    - { id: s1, part: stem }\n    - { id: t, part: terminal, with: { weight: hairline }, attach: { root: s1.top_right } }\n");
  assert.deepEqual(errorsOf(bindFiles(withGlyph(butt)).diags), []);
});
test("owner decision: part swapping to a compatible Part still binds (a Part that accepts every param and exposes every port)", () => {
  const ring3 = { path: "parts/ring3.yaml", text: hdr("Part", "ring3") + "  params:\n    width: { type: length }\n    height: { type: length, default: x_height }\n    side: { type: length, default: stem }\n    cap: { type: length, default: hairline }\n  ring: { width: width, height: height, side: side, cap: cap }\n  ports:\n    left: { at: [0, height / 2] }\n    right: { at: [width, height / 2] }\n    top: { at: [width / 2, height] }\n    bottom: { at: [width / 2, 0] }\n" };
  let files = [...SAMPLE, ring3, { path: "flavors/extra.yaml", text: hdr("Flavor", "extra") + "  type: Style\n  parts: { ring: ring3 }\n" }];
  files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, extra]");
  const r = bindFiles(files);
  assert.deepEqual(errorsOf(r.diags), [], show(errorsOf(r.diags)));
  assert.ok(r.bound);
});
test("owner decision: the two former open questions are now errors (undeclared rule param, with or without prev)", () => {
  for (const [n, params] of [["plain value", "{ ghost_param: 3 }"], ["prev", "{ ghost_param: prev * 2 }"]] as const) {
    const files = edit([...SAMPLE, { path: "flavors/extra.yaml", text: hdr("Flavor", "extra") + `  type: Style\n  rules:\n    - { selector: { matchNames: [n] }, params: ${params} }\n` }], "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, extra]");
    const r = bindFiles(files);
    assert.equal(r.bound, undefined, n);
    assert.ok(errorsOf(r.diags).some((d) => d.doc === "Flavor/extra" && d.path === "spec.rules[0].params.ghost_param"), `${n}:\n${show(r.diags)}`);
  }
});

// ================================================================ ruling 8: Bound contents, merge and resolve results carry spans (ruling 11)
test("ruling 11: merged values carry the span of the layer that set them, and `below` the one beneath (hand counts)", () => {
  const { bound } = sampleBound();
  const m = core.merge(bound, "n", "bold").merged;
  const s = m.tokens.stem.source;
  // flavors/bold.yaml line 8 "    stem: 0.29 * x_height": value at col 11, "0.29 * x_height" is 15 characters, end col 26.
  assert.deepEqual(s.span, { file: "flavors/bold.yaml", line: 8, col: 11, endLine: 8, endCol: 26 });
  assert.equal(s.text, "0.29 * x_height");
  assert.equal(s.path, "spec.tokens.stem");
  assert.equal(s.doc, "Flavor/bold");
  // it replaced flavors/base.yaml line 13 "    stem: 0.168 * x_height": value at col 11, 16 characters, end col 27.
  assert.ok(s.below, "the replaced value is kept for explain");
  assert.deepEqual(s.below.span, { file: "flavors/base.yaml", line: 13, col: 11, endLine: 13, endCol: 27 });
  assert.equal(s.below.text, "0.168 * x_height");
  // a glyph's own param: glyphs/n.yaml line 7 "  params: { width: 0.98 * x_height }": value at col 20.
  const w = core.merge(bound, "n", "regular").merged.params.width.source;
  assert.deepEqual(w.span, { file: "glyphs/n.yaml", line: 7, col: 20, endLine: 7, endCol: 35 });
});

// ================================================================ L4: order and determinism
test("L4 (M4): numeric line, not text order: line 9 comes before line 10", () => {
  // the flavor: line 5 type, 6 tokens:, then one broken token per line, lines 7 to 11. Lines 9 and 10 are the pair that text order gets wrong.
  const body = "  type: Style\n  tokens:\n" + [7, 8, 9, 10, 11].map((n) => `    t${n}: nm${n} + 1\n`).join("");
  const files = mini([flavorDoc("lines", body)], fontDoc("f", ["vm", "lines"], [{ name: "m", layers: [] }]));
  const errs = errorsOf(bindFiles(files, "f").diags);
  const lines = errs.map((d) => d.span.line);
  assert.deepEqual(lines, [...lines].sort((a, b) => a - b), `numeric order: ${lines}`);
  assert.ok(lines.includes(9) && lines.includes(10));
});
test("L4: on one line, errors come in column order", () => {
  // "  tokens: { a: q1 + 1, b: q2 + 1, c: q3 + 1 }": the three values start at cols 16, 27 and 38 (each is 6 characters plus ", " and a key of 3 characters and a space)
  const body = "  type: Style\n  tokens: { a: q1 + 1, b: q2 + 1, c: q3 + 1 }\n";
  const files = mini([flavorDoc("cols", body)], fontDoc("f", ["vm", "cols"], [{ name: "m", layers: [] }]));
  const errs = errorsOf(bindFiles(files, "f").diags).filter((d) => d.doc === "Flavor/cols");
  assert.ok(errs.length >= 3, show(errs));
  const cols = errs.map((d) => d.span.col);
  assert.deepEqual(cols, [...cols].sort((a, b) => a - b), `numeric order: ${cols}`);
  assert.deepEqual([...new Set(cols)], [16, 27, 38].slice(0, new Set(cols).size));
});
test("L4 (M4): files compare by UTF-16 code units, not localeCompare: an upper-case name sorts before a lower-case one", () => {
  const mk = (name: string, token: string) => flavorDoc(name, `  type: Style\n  tokens:\n    ${token}: nowhere + 1\n`);
  const files = mini([mk("aflav", "ta"), mk("Bflav", "tb")], fontDoc("f", ["vm", "aflav", "Bflav"], [{ name: "m", layers: [] }]));
  const errs = errorsOf(bindFiles(files, "f").diags);
  const order = errs.map((d) => d.span.file);
  assert.deepEqual(order, ["t/flavors/Bflav.yaml", "t/flavors/aflav.yaml"], "B (0x42) is before a (0x61)");
});
test("L4 (M4): the message breaks a tie by code unit: an upper-case name sorts before a lower-case one", () => {
  // one scalar, two unknown names, both reported at the same span: the order is the messages' order.
  const files = mini([flavorDoc("ties", "  type: Style\n  tokens:\n    t: alpha + Zed\n")], fontDoc("f", ["vm", "ties"], [{ name: "m", layers: [] }]));
  const errs = errorsOf(bindFiles(files, "f").diags).filter((d) => d.doc === "Flavor/ties");
  assert.ok(errs.length >= 2, show(errs));
  const same = errs.filter((d) => d.span.line === errs[0]!.span.line && d.span.col === errs[0]!.span.col);
  assert.ok(same.length >= 2, "both names are reported at the one scalar");
  assert.deepEqual(same.map((d) => d.message), [...same.map((d) => d.message)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  assert.match(same[0]!.message, /Zed/, "Zed (0x5A) sorts before alpha (0x61)");
});
test("L4: every list is sorted by file, line, column, then message, warnings and errors together", () => {
  const sets: [string, F[]][] = [
    ["sample", SAMPLE],
    ["two broken documents", edit(edit(SAMPLE, "glyphs/o.yaml", "1.07 * x_height", "x_height + 10"), "flavors/base.yaml", "stem: 0.168 * x_height", "stem: 0.168 * x_hieght")],
    ["many mutations", build(MUTS.find((m) => m.name.startsWith("a required token"))!)],
  ];
  for (const [what, files] of nonEmpty(sets, "sets")) {
    const l = core.load(files, SCHEMA);
    const b = core.bind(l.project!, FONT);
    const all = core.bindAll(l.project!);
    for (const [name, ds] of [["bind", b.diagnostics], ["bindAll", all.diagnostics]] as const) {
      assert.ok(ds.length >= 1 || what === "none", `${what}/${name} has diagnostics`);
      assert.deepEqual(ds.map((d) => core.format(d)), [...ds].sort(cmp).map((d) => core.format(d)), `${what}/${name}`);
    }
  }
});
test("L4: the same input twice gives byte-identical diagnostics and equal Bound content", () => {
  for (const files of [SAMPLE, edit(SAMPLE, "glyphs/o.yaml", "1.07 * x_height", "x_height + 10")]) {
    const a = bindFiles(files), b = bindFiles(files.map((f) => ({ ...f })));
    assert.equal(JSON.stringify(a.diags), JSON.stringify(b.diags));
    const aa = core.bindAll(a.project!), bb = core.bindAll(b.project!);
    assert.equal(JSON.stringify(aa.diagnostics), JSON.stringify(bb.diagnostics));
    assert.deepEqual(a.bound, b.bound);
    if (a.bound) {
      assert.equal(JSON.stringify(a.bound), JSON.stringify(b.bound));
      for (const g of GLYPHS) for (const m of MASTERS)
        assert.equal(JSON.stringify(core.resolveGlyph(a.bound, g, m)), JSON.stringify(core.resolveGlyph(b.bound, g, m)), `${g}/${m}`);
    }
  }
});

// ================================================================ ruling 10: fixtures/invalid.yaml through bindAll
interface Inv { file: string; replace: string; by: string; message: string; font?: string }
const INVALID = nonEmpty(parse(readFileSync(join(ROOT, "fixtures/invalid.yaml"), "utf8")) as Inv[], "fixtures/invalid.yaml");
// where each case must be reported (file) and, where the value is certain, its exact source text
const INVALID_AT: { file: string; slice?: string }[] = [
  { file: "glyphs/n.yaml", slice: "left.bse_right" },
  { file: "glyphs/n.yaml", slice: "Glif" },
  { file: "glyphs/o.yaml", slice: "1.07 * x_hieght" },
  { file: "glyphs/o.yaml" },
  { file: "flavors/bold.yaml" },
  { file: "flavors/bold.yaml" },
  { file: "flavors/bold.yaml" },
  { file: "flavors/soft.yaml" },
  { file: "flavors/soft.yaml" },
  { file: "fonts/first-slice.yaml" },
  { file: "fonts/first-slice.yaml" },
];
test("fixtures/invalid.yaml still has the 11 cases this file knows about", () => assert.equal(INVALID.length, INVALID_AT.length));
for (const [i, c] of INVALID.entries())
  test(`invalid.yaml #${i + 1} through bindAll: ${c.message}`, () => {
    let files = edit(SAMPLE, c.file, c.replace, c.by);
    if (c.font) files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", `layers: ${c.font}`);
    const l = core.load(files, SCHEMA);
    const diags = [...l.diagnostics, ...(l.project ? core.bindAll(l.project).diagnostics : [])];
    const hits = errorsOf(diags).filter((d) => core.format(d).includes(c.message));
    assert.ok(hits.length >= 1, `no error contains ${JSON.stringify(c.message)} in:\n${show(errorsOf(diags))}`);
    for (const d of hits) assert.match(core.format(d), /^[^\s:]+:\d+:\d+: error: /, "with the file:line:col prefix");
    const at = INVALID_AT[i]!;
    const d = hits.find((x) => x.span.file === at.file);
    assert.ok(d, `expected the error in ${at.file}, got ${hits.map((x) => x.span.file).join(", ")}`);
    if (at.slice !== undefined) assert.equal(sliceOf(files, d), at.slice);
    // case 8 edits Flavor/soft, which first-slice does not use, so only bindAll sees it; every other case is inside the font
    if (l.project && i !== 7) for (const r of core.bindAll(l.project).results) if (r.font === FONT) assert.equal(r.bound, undefined, "no Bound for a font with errors");
  });
