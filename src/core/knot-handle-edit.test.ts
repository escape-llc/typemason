// Independent tests for issue #122 PR 1 (edit-mode core): A) inspected stroke `tension`, B) planKnotHandleEdit, C) dragHandle.
// Contract: the newest comment on issue #122 ("Contract for PR 1"); SPEC.md sections 5, 6, 10. Written without reading the implementation.
// Expected values are hand arithmetic or the contract text; nothing was computed by running code.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";
import { inspectGlyph } from "./inspect.ts";
import * as ke from "./knotedit.ts";

type Result = { ok: true; source: string } | { ok: false; errors: string[] };
type Drag = { ok: true; dir: number; tension: number; capped?: boolean } | { ok: false; error: string };
type Pt = [number, number];
const planKnotHandleEdit = (ke as unknown as { planKnotHandleEdit: (s: string, g: string, i: string, k: number, e: { dir?: number; tension?: number }, c: { values: Record<string, number> }) => Result }).planKnotHandleEdit;

// ================================================================ B. planKnotHandleEdit
const FLOW = `# yaml-language-server: $schema=../schema/typemason.v1alpha1.schema.yaml
apiVersion: typemason/v1alpha1
kind: Glyph
metadata: { name: C }
spec:
  use:
    - id: body
      part: spline
      with:
        knots:
          # the top terminal
          - { name: head, at: [0.9 * width, 0.77 * cap_height], dir: 118, width: hairline } # keep me
          - { name: crown, at: [0.5 * width, cap_height], dir: stem_dir, width: hairline, tension: 0.4 }
          - { name: side, at: [stem / 2, 0.5 * cap_height], dir: -90, width: stem, tension: round_tension }
          - { name: base, at: [0.5 * width, 0], dir: 0.5 * 180, width: hairline }
  spacing: { left: round, right: open }
`;
const BLOCK = `apiVersion: typemason/v1alpha1
kind: Glyph
metadata: { name: B }
spec:
  use:
    - id: s
      part: spline
      with:
        knots:
          - name: tail
            at: [0, 0]
            dir: 45
            width: 10
          - name: tip
            at: [10, 10]
            dir: 90
            width: 10
            tension: 0.3
  spacing: { left: round, right: open }
`;
const ctx = { values: { stem_dir: 200, round_tension: 0.58 } };
const HEAD = "          - { name: head, at: [0.9 * width, 0.77 * cap_height], dir: 118, width: hairline } # keep me";
const okSrc = (r: Result): string => { if (!r.ok) throw new Error("expected ok, got: " + r.errors.join(" | ")); return r.source; };
const errs = (r: Result): string[] => { if (r.ok) throw new Error("expected errors, got ok"); return r.errors; };
const edit = (src: string, g: string, inst: string, k: number, e: { dir?: number; tension?: number }) => planKnotHandleEdit(src, g, inst, k, e, ctx);
const changedLines = (a: string, b: string): number[] => { const x = a.split("\n"), y = b.split("\n"); return x.map((l, i) => (l === y[i] ? -1 : i)).filter((i) => i >= 0); };

test("dir: -90 is written as 270 (reduced into [0, 360))", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: -90 })), FLOW.replace(HEAD, HEAD.replace("dir: 118,", "dir: 270,")));
});
test("dir: 360 is written as 0", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: 360 })), FLOW.replace("dir: 118,", "dir: 0,"));
});
test("dir: -0.5 + 360 style: -90.5 is 269.5", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: -90.5 })), FLOW.replace("dir: 118,", "dir: 269.5,"));
});
test("dir: 118.0004 rounds to 118 and so writes nothing (identical source)", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: 118.0004 })), FLOW);
});
test("dir: 118.12345 is rounded to 3 decimals: 118.123", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: 118.12345 })), FLOW.replace("dir: 118,", "dir: 118.123,"));
});
test("dir: written without trailing zeros: 118.5 not 118.500, 90 not 90.0", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: 118.5 })), FLOW.replace("dir: 118,", "dir: 118.5,"));
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: 90.0 })), FLOW.replace("dir: 118,", "dir: 90,"));
});
test("dir: a plain negative number in the source is replaced (side has dir: -90, edit to 45)", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 2, { dir: 45 })), FLOW.replace("dir: -90,", "dir: 45,"));
});
test("dir: the same value is unmoved: source identical (118)", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: 118 })), FLOW);
});
test("dir: only the dir scalar changes; every other byte, comment and line stays", () => {
  const out = okSrc(edit(FLOW, "C", "body", 0, { dir: 200 }));
  assert.deepEqual(changedLines(FLOW, out), [FLOW.split("\n").indexOf(HEAD)]);
  assert.ok(out.includes("# keep me"));
  assert.ok(out.includes("# the top terminal"));
  assert.equal(out.split("\n").length, FLOW.split("\n").length);
});
test("dir: editing one knot leaves the other knots' lines identical", () => {
  const out = okSrc(edit(FLOW, "C", "body", 0, { dir: 10 }));
  for (const n of ["crown", "side", "base"]) assert.equal(out.split("\n").find((l) => l.includes(`name: ${n},`)), FLOW.split("\n").find((l) => l.includes(`name: ${n},`)));
});

test("dir locked: a bare name is refused with the exact wording, naming glyph, instance, knot and #index", () => {
  const e = errs(edit(FLOW, "C", "body", 1, { dir: 210 })).join("\n");
  for (const part of ["C", "body", "crown", "#1"]) assert.ok(e.includes(part), `lacks ${part}: ${e}`);
  assert.ok(e.includes("dir is `stem_dir`, not a plain number. Locked. Edit it in the YAML."), e);
});
test("dir locked: a formula (0.5 * 180) is refused too", () => {
  const e = errs(edit(FLOW, "C", "body", 3, { dir: 91 })).join("\n");
  assert.ok(e.includes("dir is `0.5 * 180`, not a plain number. Locked. Edit it in the YAML."), e);
  assert.ok(e.includes("base"));
});
test("dir locked but evaluating to the same value: ok, nothing written (stem_dir = 200)", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 1, { dir: 200 })), FLOW);
});
test("dir locked, same value modulo 360: -160 is 200, ok and unchanged", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 1, { dir: -160 })), FLOW);
});
test("dir locked, same value within 1e-6: 200.0000004 rounds to 200, ok and unchanged", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 1, { dir: 200.0000004 })), FLOW);
});
test("dir locked formula that evaluates to 90: dir 90 is ok and unchanged", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 3, { dir: 90 })), FLOW);
});

test("tension: a plain decimal is replaced (crown 0.4 to 0.7)", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 1, { tension: 0.7 })), FLOW.replace("tension: 0.4 }", "tension: 0.7 }"));
});
test("tension: rounded to 3 decimals (0.12345 gives 0.123), 0 is allowed", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 1, { tension: 0.12345 })), FLOW.replace("tension: 0.4 }", "tension: 0.123 }"));
  assert.equal(okSrc(edit(FLOW, "C", "body", 1, { tension: 0 })), FLOW.replace("tension: 0.4 }", "tension: 0 }"));
});
test("tension: the same value after rounding is unmoved (0.4004)", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 1, { tension: 0.4004 })), FLOW);
});
test("tension: added to a flow map right after the last pair (head has none)", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { tension: 0.6 })), FLOW.replace(HEAD, HEAD.replace("width: hairline }", "width: hairline, tension: 0.6 }")));
});
test("tension: added to a flow map without a trailing comment (base)", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 3, { tension: 0.25 })), FLOW.replace("dir: 0.5 * 180, width: hairline }", "dir: 0.5 * 180, width: hairline, tension: 0.25 }"));
});
test("tension: added to a block map as a new line after the last pair at the same indentation (tail)", () => {
  const want = BLOCK.replace("            dir: 45\n            width: 10\n", "            dir: 45\n            width: 10\n            tension: 0.5\n");
  assert.equal(okSrc(edit(BLOCK, "B", "s", 0, { tension: 0.5 })), want);
});
test("tension: replaced in a block map (tip 0.3 to 0.9)", () => {
  assert.equal(okSrc(edit(BLOCK, "B", "s", 1, { tension: 0.9 })), BLOCK.replace("tension: 0.3", "tension: 0.9"));
});
test("tension locked: a name is refused with the exact wording and nothing else changes", () => {
  const e = errs(edit(FLOW, "C", "body", 2, { tension: 0.9 })).join("\n");
  assert.ok(e.includes("tension is `round_tension`, not a plain number. Locked. Edit it in the YAML."), e);
  for (const part of ["C", "body", "side", "#2"]) assert.ok(e.includes(part), `lacks ${part}`);
});
test("tension: negative, NaN and infinite values are errors naming the value", () => {
  assert.ok(errs(edit(FLOW, "C", "body", 0, { tension: -0.1 })).join("\n").includes("-0.1"));
  assert.ok(errs(edit(FLOW, "C", "body", 0, { tension: NaN })).join("\n").includes("NaN"));
  assert.ok(errs(edit(FLOW, "C", "body", 0, { tension: Infinity })).join("\n").includes("Infinity"));
});

test("{} is ok and the source unchanged", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, {})), FLOW);
});
test("dir and tension together give one patched text with only those two changes", () => {
  const out = okSrc(edit(FLOW, "C", "body", 0, { dir: 90, tension: 0.6 }));
  assert.equal(out, FLOW.replace(HEAD, HEAD.replace("dir: 118,", "dir: 90,").replace("width: hairline }", "width: hairline, tension: 0.6 }")));
});
test("a locked dir and a bad tension report both errors", () => {
  const e = errs(edit(FLOW, "C", "body", 1, { dir: 210, tension: -1 })).join("\n");
  assert.ok(e.includes("dir is `stem_dir`"), e);
  assert.ok(e.includes("-1"), e);
});
test("a locked dir blocks the whole edit: a good tension in the same call is not written", () => {
  assert.equal(errs(edit(FLOW, "C", "body", 1, { dir: 210, tension: 0.9 })).length >= 1, true);
});
test("is deterministic", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: 33, tension: 0.2 })), okSrc(edit(FLOW, "C", "body", 0, { dir: 33, tension: 0.2 })));
});
test("block map: dir replaced (tail 45 to 135) and only that line changes", () => {
  const out = okSrc(edit(BLOCK, "B", "s", 0, { dir: 135 }));
  assert.equal(out, BLOCK.replace("dir: 45", "dir: 135"));
});

test("errors: unknown glyph, instance, knot index; invalid YAML; each names what is wrong", () => {
  assert.ok(errs(edit(FLOW, "Z", "body", 0, { dir: 1 })).join("\n").includes("Z"));
  assert.ok(errs(edit(FLOW, "C", "nope", 0, { dir: 1 })).join("\n").includes("nope"));
  assert.equal(edit(FLOW, "C", "body", 9, { dir: 1 }).ok, false);
  assert.equal(edit(FLOW, "C", "body", -1, { dir: 1 }).ok, false);
  assert.equal(edit("{ a: [", "C", "body", 0, { dir: 1 }).ok, false);
});

// Owner rulings added after the first review (coordinator, 2026-12-24).
test("ruling 1: dir is reduced into [0, 360) first, then rounded to 3 decimals; a result of 360 becomes 0 (-0.0004 gives 0)", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: -0.0004 })), FLOW.replace("dir: 118,", "dir: 0,"));
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: 359.9996 })), FLOW.replace("dir: 118,", "dir: 0,"));
  assert.equal(okSrc(edit(FLOW, "C", "body", 0, { dir: 359.9994 })), FLOW.replace("dir: 118,", "dir: 359.999,"));
});
test("ruling 2: a locked tension that evaluates to the requested value (after rounding) is ok and unchanged (round_tension = 0.58)", () => {
  assert.equal(okSrc(edit(FLOW, "C", "body", 2, { tension: 0.58 })), FLOW);
  assert.equal(okSrc(edit(FLOW, "C", "body", 2, { tension: 0.5804 })), FLOW);
});
test("ruling 2: a locked tension and a different value is the locked error", () => {
  const e = errs(edit(FLOW, "C", "body", 2, { tension: 0.9 })).join("\n");
  assert.ok(e.includes("tension is `round_tension`, not a plain number. Locked. Edit it in the YAML."), e);
});
test("ruling 3: a locked dir writes nothing for the whole call, even with a valid tension", () => {
  const r = edit(FLOW, "C", "body", 1, { dir: 210, tension: 0.9 });
  assert.equal(r.ok, false);
  assert.ok(!("source" in r));
});
test("ruling 4: a tension added to a block map goes after the last pair's line, after its trailing comment, at the knot's key indentation", () => {
  const k = "            dir: 45\n            width: 10\n";
  assert.ok(BLOCK.includes(k));
  const src = BLOCK.replace(k, "            dir: 45\n            width: 10 # w\n");
  const want = BLOCK.replace(k, "            dir: 45\n            width: 10 # w\n            tension: 0.5\n");
  assert.equal(okSrc(edit(src, "B", "s", 0, { tension: 0.5 })), want);
});

// ================================================================ C. dragHandle (rewritten for issue #140: KE14, KE16, KE17; direction part KE02 unchanged)
// Stroke: prev (-40,10) dir 0; K = (10,10) dir 0 own tension 0.5 (index 1); next (60,40) dir 0; stroke tension S = 0.5, open.
//   Segment K -> next: d = |(50,30)| = 58.31, d/3 = 19.44. Segment prev -> K: d = 50, d/3 = 16.667.
const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= 1e-9, `${what}: expected ${want}, got ${got}`);
type DK = { at: Pt; dir: number; tension?: number };
type DStroke = { closed: boolean; tension: number; knots: DK[] };
const dragHandle2 = (ke as unknown as { dragHandle: (s: DStroke, i: number, side: "in" | "out", to: Pt) => (Drag & { capped?: boolean }) }).dragHandle;
const K: DK = { at: [10, 10], dir: 0, tension: 0.5 };
const ST: DStroke = { closed: false, tension: 0.5, knots: [{ at: [-40, 10], dir: 0 }, K, { at: [60, 40], dir: 0 }] };
const drag = (side: "in" | "out", to: Pt, stroke: DStroke = ST) => { const r = dragHandle2(stroke, 1, side, to); if (!r.ok) throw new Error(r.error); return r; };

test("dragHandle out: dropped straight above gives dir 90; dout 90 meets next's din 0 at M = (10,40), t = 30: tension 20 / 30 = 0.667", () => {
  const r = drag("out", [10, 30]);
  near(r.dir, 90, "dir"); near(r.tension, 0.667, "tension"); assert.equal(r.capped, false);
});
test("dragHandle out, the eight directions by quadrant (vector from the knot)", () => {
  const cases: [Pt, number][] = [[[20, 10], 0], [[20, 20], 45], [[10, 20], 90], [[0, 20], 135], [[0, 10], 180], [[0, 0], 225], [[10, 0], 270], [[20, 0], 315]];
  for (const [to, want] of cases) near(drag("out", to).dir, want, `to ${to}`);
});
test("dragHandle out: a drop due east gives dir 0, never -0 or 360", () => {
  const r = drag("out", [30, 10]);
  assert.ok(!Object.is(r.dir, -0));
  assert.equal(r.dir, 0);
});
test("dragHandle out: the tension comes from the real segment, not a ratio (diagonal drop to (20,20): L = 14.142; at 45 degrees y = 40 is reached at t = 30 / sin 45 = 42.43, M = (40,40), s = 20 > 0; 14.142 / 42.43 = 0.333)", () => {
  near(drag("out", [20, 20]).tension, 0.333, "tension");
});
test("dragHandle out fallback: dir rounds to 3 decimals (vector (3,1): 18.43494882 gives 18.435); the tangents then meet behind next (s = 60 - 100 < 0), so d/3 = 19.436: tension 3.1623 * 0.5 / 19.436 = 0.081", () => {
  const r = drag("out", [13, 11]);
  near(r.dir, 18.435, "dir"); near(r.tension, 0.081, "tension");
});
test("dragHandle in: the in handle lies along dir + 180, so dir is the angle of (at - to): to the left gives 0", () => {
  near(drag("in", [0, 10]).dir, 0, "left");
  near(drag("in", [-5, 10]).dir, 0, "further left");
});
test("dragHandle in, quadrants: to above gives 270, to the right gives 180, to below gives 90", () => {
  near(drag("in", [10, 20]).dir, 270, "above");
  near(drag("in", [20, 10]).dir, 180, "right");
  near(drag("in", [10, 0]).dir, 90, "below");
  near(drag("in", [0, 0]).dir, 45, "below left: at - to = (10, 10)");
});
test("dragHandle in: collinear tangents (prev dout 0, din 0) are the fallback, d/3 = 16.667, S = 0.5: L = 10 gives 0.3, L = 20 gives 0.6", () => {
  near(drag("in", [0, 10]).tension, 0.3, "L 10");
  near(drag("in", [-10, 10]).tension, 0.6, "L 20");
});
test("dragHandle: a knot dir other than 0 does not change the result (the angle is absolute)", () => {
  near(drag("out", [10, 30], { ...ST, knots: [ST.knots[0]!, { ...K, dir: 123 }, ST.knots[2]!] }).dir, 90, "dir");
});
test("dragHandle: a drop on the knot is an error, never a throw (the old 'started on its knot' and 'tension 0' refusals are gone: see KE17)", () => {
  const a = dragHandle2(ST, 1, "out", [10, 10]);
  assert.equal(a.ok, false);
  if (!a.ok) assert.ok(typeof a.error === "string" && a.error.length > 0);
  // a knot tension of 0 no longer refuses: the tension is found from the segment (20 / 30 = 0.667).
  near(drag("out", [10, 30], { ...ST, knots: [ST.knots[0]!, { ...K, tension: 0 }, ST.knots[2]!] }).tension, 0.667, "tension 0 knot");
});

// ================================================================ A. Inspected stroke tension
type F = { path: string; text: string };
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) =>
  readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort().map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") })));
assert.ok(SAMPLE.length > 0, "vacuous: no sample files");
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const part = (name: string, body: string): F => ({ path: `parts/${name}.yaml`, text: hdr("Part", name) + (body.includes("  params:") ? "" : "  params: {}\n") + body });
const PARTS: F[] = [
  { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
  part("tk", "  curve:\n    tension: 0.5\n    knots:\n      - { name: foot, at: [0, 0], dir: 0, width: u, tension: 0.8 }\n      - { name: tip, at: [10 * u, 10 * u], dir: 90, width: u }\n"),
  part("tz", "  curve:\n    tension: 0\n    knots:\n      - { name: foot, at: [0, 0], dir: 0, width: u }\n      - { name: tip, at: [10 * u, 10 * u], dir: 90, width: u }\n"),
  part("ln", "  line: { from: [0, 0], to: [5 * u, 0], width: u, cut: square }\n"),
  part("sh", "  shape:\n    points:\n      - [0, 0]\n      - [4 * u, 0]\n      - [4 * u, 2 * u]\n      - [0, 2 * u]\n"),
];
function inspectUse(use: string[]) {
  const text = hdr("Glyph", "zq") + "  use:\n" + use.map((u) => `    - ${u}\n`).join("") + "  spacing: { left: straight, right: straight }\n";
  let files: F[] = [...SAMPLE, ...PARTS, { path: "glyphs/zq.yaml", text }];
  const swap = (path: string, a: string, b: string) => { files = files.map((f) => (f.path === path ? (assert.ok(f.text.includes(a)), { ...f, text: f.text.replace(a, b) }) : f)); };
  swap("fonts/first-slice.yaml", ", s, v]", ", s, v, zq]");
  swap("fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, pl]");
  const l = (raw as unknown as { load(f: F[], s: unknown): { project?: object; diagnostics: { severity: string }[] } }).load(files, SCHEMA);
  assert.ok(l.project, "load");
  const b = (raw as unknown as { bind(p: object, f: string): { bound?: object; diagnostics: { severity: string }[] } }).bind(l.project!, "first-slice");
  assert.deepEqual(b.diagnostics.filter((d) => d.severity === "error"), []);
  return (inspectGlyph as unknown as (b: object, g: string, m: string) => { instances: { id: string; kind: string; tension?: number }[] })(b.bound!, "zq", "regular").instances;
}
test("inspect: a curve stroke carries its own tension (0.5), whether or not its knots have their own", () => {
  const i = inspectUse(["{ id: t, part: tk }"]);
  assert.equal(i[0]!.tension, 0.5);
});
test("inspect: a curve stroke with tension 0 reports 0 (present, not absent)", () => {
  const i = inspectUse(["{ id: z, part: tz }"]);
  assert.equal(Object.prototype.hasOwnProperty.call(i[0], "tension"), true);
  assert.equal(i[0]!.tension, 0);
});
test("inspect: a line (a stroke of tension 0) reports tension 0", () => {
  const i = inspectUse(["{ id: l, part: ln }"]);
  assert.equal(i[0]!.kind, "stroke");
  assert.equal(i[0]!.tension, 0);
});
test("inspect: a shape has no tension key", () => {
  const i = inspectUse(["{ id: s, part: sh }"]);
  assert.equal(i[0]!.kind, "shape");
  assert.equal(Object.prototype.hasOwnProperty.call(i[0], "tension"), false);
});
test("inspect: the sample's spline stroke reports the stacked round_tension for the master (0.6: grotesque overrides base's 0.58)", () => {
  const b = (() => {
    const l = (raw as unknown as { load(f: F[], s: unknown): { project?: object } }).load(SAMPLE, SCHEMA);
    return (raw as unknown as { bind(p: object, f: string): { bound?: object } }).bind(l.project!, "arcs").bound!;
  })();
  const ins = (inspectGlyph as unknown as (b: object, g: string, m: string) => { instances: { id: string; tension?: number }[] })(b, "C", "regular");
  assert.equal(ins.instances.find((x) => x.id === "body")!.tension, 0.6);
});
