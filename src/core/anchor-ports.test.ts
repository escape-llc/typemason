// Independent tests for issue #52: a glyph anchor may refer to a port of an instance, `id.port.x`, `.y`, `.dir`, `.width`, exactly like `at`
// in `use` does (SPEC 4: "In a Glyph, id.port.x, .y, .dir and .width refer to instances defined earlier in use").
// Contract: the comment headed "Contract (owner go" on issue #52; SPEC.md sections 5 (place, ports, flip, attach), 6, 8 (space) and 9 (export).
// Written without reading the implementation. Every expected value is worked out by hand in the comments (reusing the numbers of
// inspect.test.ts: flavor `pl` gives u = 10 font units at upm 1000; a stroke of part `ln` has width 2 * u = 20).
//
// The one tiny API choice the contract leaves open: anchor errors are asserted on the diagnostics of `buildFont` (every master is built, so
// "naming ... master" is checkable); a failed place must not hide the anchor error (see the "failed to place" test).
// `.dir` is a ratio (SPEC 4), so tests write `p.mid.dir * u` (ratio x length = length) to put an angle into a coordinate: dir 90 -> 900.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";
import { inspectGlyph } from "./inspect.ts";

type Pt = readonly [number, number];
interface Diag { severity: "error" | "warning"; message: string; doc: string; path: string; text: string; span: unknown }
interface Spaced { glyph: string; master: string; advance: number; anchors: Record<string, Pt> }
interface Built { masters: { name: string; glyphs: Spaced[] }[] }
interface F { path: string; text: string }
interface OutFile { path: string; text: string }
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  buildFont(bound: object): { built?: Built; diagnostics: Diag[] };
  exportFont(bound: object, built: Built): { files: OutFile[]; diagnostics: Diag[] };
  format(d: Diag): string;
}
const core = raw as unknown as Core;
const inspect = inspectGlyph as unknown as (b: object, glyph: string, master: string) => { anchors: Record<string, Pt>; lsb: number; diagnostics: Diag[] };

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
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const part = (name: string, body: string): F => ({ path: `parts/${name}.yaml`, text: hdr("Part", name) + (body.includes("  params:") ? "" : "  params: {}\n") + body });

const PW = "    w: { type: length, default: 2 * u }\n";
const LN_PARAMS = "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n" + PW;
const LN_BODY = "  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n";
const TEST_PARTS: F[] = [
  { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
  part("ln", LN_PARAMS + LN_BODY),
  // Declared ports on a horizontal line: mid (dx/2, 0) dir 450 width w; wrap (0, 50) dir 360 (no width); plain (0, -50) with neither.
  part("pp", LN_PARAMS.replace("    dy: { type: length, default: 0 }\n", "") + "  line: { from: [0, 0], to: [dx, 0], width: w, cut: square }\n" +
    "  ports:\n    mid: { at: [dx / 2, 0], dir: 450, width: w }\n    wrap: { at: [0, 5 * u], dir: 360 }\n    plain: { at: [0, 0 - 5 * u] }\n"),
  // arcq: knots a (0,0) dir 90 and b (600,600) dir 0, width 20.
  part("arcq", "  params:\n" + PW + "  curve:\n    tension: 0.5\n    knots:\n      - { name: a, at: [0, 0], dir: 90, width: w }\n      - { name: b, at: [60 * u, 60 * u], dir: 0, width: w }\n"),
];

interface Opts { anchors?: string; advance?: string; glyph?: string }
/** A test glyph "zp" with the given `use` lines. By default `advance: 30 * u` (nothing shifts); pass advance: "" for `spacing`. */
function zp(use: string[], o: Opts = {}): F[] {
  const adv = o.advance === undefined ? "30 * u" : o.advance;
  const text = hdr("Glyph", "zp") + "  use:\n" + use.map((u) => `    - ${u}\n`).join("") +
    (o.anchors ? `  anchors: ${o.anchors}\n` : "") +
    (adv ? `  advance: ${adv}\n` : "  spacing: { left: straight, right: straight }\n");
  let files: F[] = [...SAMPLE, ...TEST_PARTS, { path: "glyphs/zp.yaml", text }];
  files = edit(files, "fonts/first-slice.yaml", ", s, v]", ", s, v, zp]");
  return edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, pl]");
}
function bound(files: F[]): object {
  const l = core.load(files, SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  const b = core.bind(l.project, FONT);
  assert.deepEqual(errorsOf([...l.diagnostics, ...b.diagnostics]), [], `must bind:\n${show(b.diagnostics)}`);
  assert.ok(b.bound, "a Bound exists");
  return b.bound!;
}
/** Build and return the anchors of glyph zp in a master; fails with the diagnostics if the build has errors. */
function anchorsOf(use: string[], anchors: string, master = "regular", o: Opts = {}): Record<string, Pt> {
  const r = core.buildFont(bound(zp(use, { ...o, anchors })));
  assert.deepEqual(errorsOf(r.diagnostics), [], `must build:\n${show(r.diagnostics)}`);
  assert.ok(r.built, "built exists");
  const m = r.built!.masters.find((x) => x.name === master);
  assert.ok(m, `no master ${master}`);
  const g = m!.glyphs.find((x) => x.glyph === "zp");
  assert.ok(g, "glyph zp built");
  return g!.anchors;
}
const near = (got: number, want: number, what: string, tol = 1e-9) => assert.ok(Math.abs(got - want) <= tol, `${what}: expected ${want}, got ${got}`);
const pt = (got: Pt | undefined, want: Pt, what: string, tol = 1e-9) => {
  assert.ok(got, `${what}: missing`);
  near(got![0], want[0], `${what}.x`, tol);
  near(got![1], want[1], `${what}.y`, tol);
};

const STEM = (id = "st", extra = "") => `{ id: ${id}, part: ln, with: { dy: 50 * u }${extra ? ", " + extra : ""} }`;
const PP = "{ id: p, part: pp, with: { dx: 50 * u }, at: [10 * u, 20 * u] }";
const ARC = "{ id: arc, part: arcq }";

// ================================================================ the plain case
// A stem `st`: line (0,0) -> (0,500), ports start (0,0) dir 90 width 20, end (0,500) dir 90 width 20. The glyph has `advance`, so no shift.
test("anchor port: top: [st.end.x, st.end.y] on a stem is (0,500); base from st.start is (0,0)", () => {
  const a = anchorsOf([STEM()], "{ top: [st.end.x, st.end.y], base: [st.start.x, st.start.y] }");
  assert.deepEqual(Object.keys(a).sort(), ["base", "top"]);
  pt(a["top"], [0, 500], "top");
  pt(a["base"], [0, 0], "base");
});
test("anchor port: an anchor may mix a port with tokens and arithmetic (x = st.end.x + 3 * u = 30, y = st.end.y - u = 490)", () => {
  const a = anchorsOf([STEM()], "{ top: [st.end.x + 3 * u, st.end.y - u] }");
  pt(a["top"], [30, 490], "top");
});
test("anchor port: a port anchor and a token anchor live together in one glyph", () => {
  const a = anchorsOf([STEM()], "{ top: [st.end.x, st.end.y], side: [7 * u, 12 * u] }");
  pt(a["top"], [0, 500], "top");
  pt(a["side"], [70, 120], "side");
});
test("anchor port: the same in every master (the stem does not depend on weight)", () => {
  for (const m of MASTERS) pt(anchorsOf([STEM()], "{ top: [st.end.x, st.end.y] }", m)["top"], [0, 500], `${m} top`);
});
test("anchor port: a curve stroke's named knot ports: arc.b is (600,600), arc.end (600,600), arc.a (0,0)", () => {
  const a = anchorsOf([ARC], "{ p1: [arc.b.x, arc.b.y], p2: [arc.end.x, arc.end.y], p3: [arc.a.x, arc.a.y] }");
  pt(a["p1"], [600, 600], "p1");
  pt(a["p2"], [600, 600], "p2");
  pt(a["p3"], [0, 0], "p3");
});

// ================================================================ .dir and .width
// Ports of the stem: dir 90, width 20. `st.end.dir * u` = 90 * 10 = 900 (a ratio times a length is a length); `st.end.width` = 20.
test("anchor port: .dir and .width of a stem port: dir 90 -> x = 90 * u = 900, width 20", () => {
  const a = anchorsOf([STEM()], "{ q: [st.end.dir * u, st.end.width] }");
  pt(a["q"], [900, 20], "q");
});
test("anchor port: .dir and .width of the curve ports: arc.b dir 0 and width 20; arc.a dir 90", () => {
  const a = anchorsOf([ARC], "{ q: [arc.b.dir * u, arc.b.width], r: [arc.a.dir * u, arc.a.width] }");
  pt(a["q"], [0, 20], "q");
  pt(a["r"], [900, 20], "r");
});

// ================================================================ declared ports
// PP: part pp, dx = 500, placed at (100,200). mid = (100 + 250, 200) = (350,200) dir 450 -> 90, width 20. wrap = (100, 200 + 50) = (100,250) dir 360 -> 0, no width.
// plain = (100, 200 - 50) = (100,150), no dir, no width.
test("anchor port: a declared port: p.mid is (350,200); p.wrap is (100,250); p.plain is (100,150)", () => {
  const a = anchorsOf([PP], "{ m: [p.mid.x, p.mid.y], w: [p.wrap.x, p.wrap.y], n: [p.plain.x, p.plain.y] }");
  pt(a["m"], [350, 200], "mid");
  pt(a["w"], [100, 250], "wrap");
  pt(a["n"], [100, 150], "plain");
});
test("anchor port: a declared port's .dir is reduced to [0,360) (mid 450 -> 90 -> x = 900; wrap 360 -> 0) and .width is 20", () => {
  const a = anchorsOf([PP], "{ m: [p.mid.dir * u, p.mid.width], w: [p.wrap.dir * u, 0] }");
  pt(a["m"], [900, 20], "mid");
  pt(a["w"], [0, 0], "wrap");
});

// ================================================================ moved instances
test("anchor port: an instance moved by `at` reports the placed port (hb at (-500,110), dx 1000: end (500,110), start (-500,110))", () => {
  const hb = "{ id: hb, part: ln, with: { dx: 100 * u }, at: [-50 * u, 11 * u] }";
  const a = anchorsOf([hb], "{ e: [hb.end.x, hb.end.y], s: [hb.start.x, hb.start.y] }");
  pt(a["e"], [500, 110], "end");
  pt(a["s"], [-500, 110], "start");
});
// Butt attach: bar (dx 300) start onto st.end (0,500): translation (0,500), bar.end (300,500). Attaching end onto st.end: translation (-300,500): bar.start (-300,500).
test("anchor port: an instance moved by attach (butt) reports the attached port: bar.end (300,500)", () => {
  const bar = "{ id: bar, part: ln, with: { dx: 30 * u }, attach: { start: st.end } }";
  const a = anchorsOf([STEM(), bar], "{ e: [bar.end.x, bar.end.y], s: [bar.start.x, bar.start.y] }");
  pt(a["e"], [300, 500], "bar.end");
  pt(a["s"], [0, 500], "bar.start");
});
test("anchor port: attach through the other port: bar.end on st.end gives bar.start (-300,500)", () => {
  const bar = "{ id: bar, part: ln, with: { dx: 30 * u }, attach: { end: st.end } }";
  const a = anchorsOf([STEM(), bar], "{ s: [bar.start.x, bar.start.y] }");
  pt(a["s"], [-300, 500], "bar.start");
});
// Smooth attach: bar.start (dir 0) onto st.end (dir 90): rotated 90 degrees about its origin, then moved to (0,500): bar.end (0, 500 + 300) = (0,800), dir 90.
test("anchor port: attach with join smooth: bar.end is (0,800) and its .dir is 90 (x = 900 in the second anchor)", () => {
  const bar = "{ id: bar, part: ln, with: { dx: 30 * u }, attach: { start: st.end }, join: smooth }";
  const a = anchorsOf([STEM(), bar], "{ e: [bar.end.x, bar.end.y], d: [bar.end.dir * u, 0] }");
  pt(a["e"], [0, 800], "bar.end");
  pt(a["d"], [900, 0], "bar.end.dir");
});
// Two attaches (similarity): tg at (100,0) dy 500, sim dx 1000 start->tg.start (100,0), end->tg.end (100,500): sim.end is (100,500), width stays 20.
test("anchor port: an instance placed by two attaches reports the similarity's ports: sim.end (100,500), width 20", () => {
  const tg = "{ id: tg, part: ln, with: { dy: 50 * u }, at: [10 * u, 0] }";
  const sim = "{ id: sim, part: ln, with: { dx: 100 * u }, attach: { start: tg.start, end: tg.end } }";
  const a = anchorsOf([tg, sim], "{ e: [sim.end.x, sim.end.y], w: [sim.end.width, 0] }");
  pt(a["e"], [100, 500], "sim.end");
  pt(a["w"], [20, 0], "sim.end.width");
});
test("anchor port: an instance placed relative to a port of an earlier one (at: [st.end.x + 2 * u, st.end.y]) is reported where it landed", () => {
  // tip: line dx 500 at (20,500): start (20,500), end (520,500).
  const tip = "{ id: tip, part: ln, with: { dx: 50 * u }, at: [st.end.x + 2 * u, st.end.y] }";
  const a = anchorsOf([STEM(), tip], "{ e: [tip.end.x, tip.end.y] }");
  pt(a["e"], [520, 500], "tip.end");
});

// ================================================================ flip
// SPEC 5: flip is about the part's origin (x -> -x for horizontal, y -> -y for vertical), `dir` -> 180 - dir (horizontal), -dir (vertical); dirs reduced to [0,360).
// Horizontal line dx 500 flipped horizontally: end (-500,0), dir 0 -> 180 (x = 1800 as dir * u). Then moved by `at`.
test("anchor port: a part flipped horizontally: f.end is (-500,0), its .dir 180", () => {
  const f = "{ id: f, part: ln, flip: horizontal, with: { dx: 50 * u } }";
  const a = anchorsOf([f], "{ e: [f.end.x, f.end.y], d: [f.end.dir * u, 0] }");
  pt(a["e"], [-500, 0], "f.end");
  pt(a["d"], [1800, 0], "f.end.dir");
});
test("anchor port: a flipped part moved by `at`: horizontal flip, dx 500, at (100,200): end (-500 + 100, 0 + 200) = (-400,200)", () => {
  const f = "{ id: f, part: ln, flip: horizontal, with: { dx: 50 * u }, at: [10 * u, 20 * u] }";
  const a = anchorsOf([f], "{ e: [f.end.x, f.end.y] }");
  pt(a["e"], [-400, 200], "f.end");
});
// Stem (dy 500) flipped vertically: end (0,-500); dir 90 -> -90 -> 270 (x = 2700).
test("anchor port: a part flipped vertically: stem end is (0,-500), its .dir 270", () => {
  const f = "{ id: f, part: ln, flip: vertical, with: { dy: 50 * u } }";
  const a = anchorsOf([f], "{ e: [f.end.x, f.end.y], d: [f.end.dir * u, 0] }");
  pt(a["e"], [0, -500], "f.end");
  pt(a["d"], [2700, 0], "f.end.dir");
});
// A declared port flipped horizontally: pp dx 500, mid (250,0) dir 90 -> 180 - 90 = 90; plain (0,-50) -> (0,-50) (x is 0); wrap (0,50) dir 0 -> 180.
test("anchor port: a flipped part's declared ports: mid (250,0) -> (-250,0) with dir 90 (180 - 90); wrap dir 0 -> 180", () => {
  const f = "{ id: f, part: pp, flip: horizontal, with: { dx: 50 * u } }";
  const a = anchorsOf([f], "{ m: [f.mid.x, f.mid.y], md: [f.mid.dir * u, 0], wd: [f.wrap.dir * u, 0] }");
  pt(a["m"], [-250, 0], "mid");
  pt(a["md"], [900, 0], "mid.dir");
  pt(a["wd"], [1800, 0], "wrap.dir");
});

// ================================================================ spacing
// SPEC 8: the outline shifts by dx = lsb - minX; "applied to points, control points and anchors". A port anchor is in the placed frame first, then shifted
// exactly as a token anchor is. Stem x -10..10: minX = -10, so dx = lsb + 10.
test("anchor port: a port anchor shifts with spacing exactly like a token anchor at the same place", () => {
  const files = zp([STEM()], { advance: "", anchors: "{ via_port: [st.end.x, st.end.y], via_token: [0, 0 + 50 * u] }" });
  const b = bound(files);
  const r = core.buildFont(b);
  assert.deepEqual(errorsOf(r.diagnostics), [], show(r.diagnostics));
  for (const m of MASTERS) {
    const g = r.built!.masters.find((x) => x.name === m)!.glyphs.find((x) => x.glyph === "zp")!;
    assert.deepEqual(g.anchors["via_port"], g.anchors["via_token"], `${m}: the two anchors land together`);
    assert.equal(g.anchors["via_port"]![1], 500, `${m}: y is not shifted`);
    // x = (placed 0) + dx = 0 + (lsb - (-10)) = lsb + 10; lsb comes from the spaced outline in inspect; both are rounded once, so allow 1.
    const i = inspect(b, "zp", m);
    near(g.anchors["via_port"]![0], i.lsb + 10, `${m}: x = lsb + 10`, 1);
    assert.ok(g.anchors["via_port"]![0] !== 0, `${m}: really shifted (lsb > -10)`);
  }
});

// ================================================================ rounding and the UFO
// dy = 1001 * u / 20 = 500.5; the anchor y 500.5 rounds half up to 501 (SPEC 8), once, in the glif: <anchor name="top" x="0" y="501"/>.
test("anchor port: the UFO glif has the anchor with the rounded value (500.5 -> 501)", () => {
  const files = zp(["{ id: st, part: ln, with: { dy: 1001 * u / 20 } }"], { anchors: "{ top: [st.end.x, st.end.y] }" });
  const b = bound(files);
  const r = core.buildFont(b);
  assert.deepEqual(errorsOf(r.diagnostics), [], show(r.diagnostics));
  const out = core.exportFont(b, r.built!);
  assert.deepEqual(errorsOf(out.diagnostics), [], show(out.diagnostics));
  const glif = out.files.find((f) => /^ufo\/regular\.ufo\/glyphs\/zp\.glif$/.test(f.path));
  assert.ok(glif, `glif zp.glif exists (has ${out.files.filter((f) => f.path.includes("regular")).map((f) => f.path).slice(0, 5).join(", ")} ...)`);
  const tag = glif!.text.match(/<anchor\b[^>]*\bname="top"[^>]*>/);
  assert.ok(tag, `an anchor "top" in the glif:\n${glif!.text}`);
  assert.match(tag![0], /\bx="0"/);
  assert.match(tag![0], /\by="501"/);
});

// ================================================================ byte-identical output
// A glyph whose anchors name ports gives the same bytes as the glyph whose anchors are the same numbers written as token expressions
// (stem end (0,500), start (0,0)), for an advance glyph and for a spaced glyph, in every output file.
test("anchor port: output is byte-identical to the same glyph with token anchors (advance glyph and spaced glyph)", () => {
  for (const advance of ["30 * u", ""]) {
    const via_port = zp([STEM()], { advance, anchors: "{ top: [st.end.x, st.end.y], base: [st.start.x, st.start.y] }" });
    const via_token = zp([STEM()], { advance, anchors: "{ top: [0, 50 * u], base: [0, 0] }" });
    const outOf = (files: F[]) => {
      const b = bound(files);
      const r = core.buildFont(b);
      assert.deepEqual(errorsOf(r.diagnostics), [], show(r.diagnostics));
      return core.exportFont(b, r.built!).files;
    };
    const p = outOf(via_port);
    const t = outOf(via_token);
    assert.ok(p.length > 10, "not vacuous");
    assert.equal(JSON.stringify(p), JSON.stringify(t), `advance "${advance}": same files, same bytes`);
    assert.ok(p.some((f) => f.text.includes('name="top"')), "the anchor is in the output");
  }
});
test("anchor port: building twice gives identical output (determinism)", () => {
  const b = bound(zp([STEM(), PP], { anchors: "{ top: [st.end.x, st.end.y], m: [p.mid.x, p.mid.y] }" }));
  const run = () => JSON.stringify(core.exportFont(b, core.buildFont(b).built!).files);
  assert.equal(run(), run());
});

// ================================================================ inspect
test("anchor port: inspectGlyph().anchors includes port anchors, as placed (before spacing): top (0,500), base (0,0), a token anchor too", () => {
  const b = bound(zp([STEM()], { advance: "", anchors: "{ top: [st.end.x, st.end.y], base: [st.start.x, st.start.y], side: [7 * u, 12 * u] }" }));
  const r = inspect(b, "zp", "regular");
  assert.deepEqual(errorsOf(r.diagnostics), [], show(r.diagnostics));
  assert.deepEqual(Object.keys(r.anchors).sort(), ["base", "side", "top"]);
  pt(r.anchors["top"], [0, 500], "top");
  pt(r.anchors["base"], [0, 0], "base");
  pt(r.anchors["side"], [70, 120], "side");
});
test("anchor port: inspect gives the declared port, the flipped part and the attached bar values too", () => {
  const f = "{ id: f, part: ln, flip: horizontal, with: { dx: 50 * u } }";
  const bar = "{ id: bar, part: ln, with: { dx: 30 * u }, attach: { start: st.end } }";
  const b = bound(zp([STEM(), PP, f, bar], { anchors: "{ m: [p.mid.x, p.mid.y], f: [f.end.x, f.end.y], b: [bar.end.x, bar.end.y] }" }));
  const r = inspect(b, "zp", "regular");
  pt(r.anchors["m"], [350, 200], "m");
  pt(r.anchors["f"], [-500, 0], "f");
  pt(r.anchors["b"], [300, 500], "b");
});

// ================================================================ errors
// Each error names the glyph (zp), the anchor, the master, and says what was wrong; all of them are reported together in one buildFont run, for every master.
const BAD_PLACE = "{ id: bad, part: ln, with: { dx: 0 }, attach: { start: st.start, end: st.end } }"; // own start and end both (0,0): a place error (SPEC 5, < 1e-9 apart)
const buildErrors = (use: string[], anchors: string): Diag[] => {
  const r = core.buildFont(bound(zp(use, { anchors })));
  assert.equal(r.built, undefined, "an error: no built");
  return errorsOf(r.diagnostics);
};
/** Some error names the glyph, the anchor and the master (each master), and says `want`. */
function assertReported(ds: Diag[], anchor: string, want: RegExp, what: string) {
  for (const m of MASTERS) {
    const hit = ds.filter((d) => {
      const t = core.format(d);
      return t.includes(anchor) && t.includes("zp") && t.includes(m);
    });
    assert.ok(hit.length > 0, `${what}: no error naming glyph zp, anchor ${anchor} and master ${m}. Got:\n${show(ds)}`);
    assert.ok(hit.some((d) => want.test(core.format(d))), `${what} (${m}): expected the message to match ${want}. Got:\n${hit.map((d) => core.format(d)).join("\n")}`);
    assert.ok(hit.every((d) => d.doc === "Glyph/zp"), `${what} (${m}): doc is Glyph/zp, got ${hit.map((d) => d.doc).join(",")}`);
  }
}
// Arbiter amendment (recorded on #52): bind already checks every name in an anchor, once, before any master is built (SPEC 3: a problem is reported
// once, at the lowest layer where it appears). So unknown instance, unknown port and .dir/.width on a port without it are BIND errors, reported once
// (not per master); only "the instance failed to place" can be known at build, and is reported per master.
function bindErrors(use: string[], anchors: string): Diag[] {
  const l = core.load(zp(use, { anchors }), SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  const b = core.bind(l.project, FONT);
  return errorsOf([...l.diagnostics, ...b.diagnostics]);
}
/** Some bind error is on Glyph/zp, names the anchor (in its path or text) and says `want`. */
function assertBindReported(ds: Diag[], anchor: string, want: RegExp, what: string) {
  const hit = ds.filter((d) => core.format(d).includes(anchor) && core.format(d).includes("zp"));
  assert.ok(hit.length > 0, `${what}: no bind error naming glyph zp and anchor ${anchor}. Got:\n${show(ds)}`);
  assert.ok(hit.some((d) => want.test(core.format(d))), `${what}: expected the message to match ${want}. Got:\n${hit.map((d) => core.format(d)).join("\n")}`);
  assert.ok(hit.every((d) => d.doc === "Glyph/zp"), `${what}: doc is Glyph/zp, got ${hit.map((d) => d.doc).join(",")}`);
}
test("anchor port error: an unknown instance names the instance (bind)", () => {
  assertBindReported(bindErrors([STEM()], "{ ghost_a: [nope.end.x, 0] }"), "ghost_a", /nope/, "unknown instance");
});
test("anchor port error: an unknown port names the instance and the port (bind)", () => {
  assertBindReported(bindErrors([STEM()], "{ ghost_b: [st.zzz.x, 0] }"), "ghost_b", /zzz/, "unknown port");
});
test("anchor port error: .dir on a port that has no dir (p.plain) names the port and dir (bind)", () => {
  assertBindReported(bindErrors([PP], "{ ghost_c: [p.plain.dir * u, 0] }"), "ghost_c", /plain[\s\S]*dir|dir[\s\S]*plain/, ".dir on a port without dir");
});
test("anchor port error: .width on a port that has no width (p.wrap) names the port and width (bind)", () => {
  assertBindReported(bindErrors([PP], "{ ghost_d: [p.wrap.width, 0] }"), "ghost_d", /wrap[\s\S]*width|width[\s\S]*wrap/, ".width on a port without width");
});
test("anchor port error: an instance that failed to place cannot be referred to (names the instance; build, every master)", () => {
  assertReported(buildErrors([STEM(), BAD_PLACE], "{ ghost_e: [bad.end.x, 0] }"), "ghost_e", /bad/, "instance that failed to place");
});
test("anchor port error: the four bind kinds, with a good anchor beside them, are reported together in one bind run", () => {
  const ds = bindErrors([STEM(), PP],
    "{ ghost_a: [nope.end.x, 0], ghost_b: [st.zzz.x, 0], ghost_c: [p.plain.dir * u, 0], ghost_d: [p.wrap.width, 0], fine: [st.end.x, st.end.y] }");
  assertBindReported(ds, "ghost_a", /nope/, "unknown instance");
  assertBindReported(ds, "ghost_b", /zzz/, "unknown port");
  assertBindReported(ds, "ghost_c", /plain/, ".dir");
  assertBindReported(ds, "ghost_d", /wrap/, ".width");
  assert.ok(!ds.some((d) => core.format(d).includes("fine")), "the good anchor is not blamed");
});
test("anchor port error: a failed-place anchor and a good anchor: only the bad one is blamed, in every master", () => {
  const ds = buildErrors([STEM(), BAD_PLACE], "{ ghost_e: [bad.end.x, 0], fine: [st.end.x, st.end.y] }");
  assertReported(ds, "ghost_e", /bad/, "failed place");
  assert.ok(!ds.some((d) => core.format(d).includes("fine")), "the good anchor is not blamed");
});
test("anchor port error: two bad anchors of one glyph in one bind run give two separate errors, not only the first", () => {
  const ds = bindErrors([STEM()], "{ ghost_a: [nope.end.x, 0], ghost_b: [st.zzz.x, 0] }");
  assertBindReported(ds, "ghost_a", /nope/, "first");
  assertBindReported(ds, "ghost_b", /zzz/, "second");
});
