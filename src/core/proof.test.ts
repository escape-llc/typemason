// Independent tests for issue #34 (M2d): the proof SVG and cross-master compatibility.
// Contract: #14 comment 7897918060 section 5, plus the guide-lines addition on #34; docs/LAWS.md F01 and F02; SPEC.md sections 5, 6, 11.
// Written without reading any implementation of proof. Expected numbers come from hand arithmetic (shown in comments),
// from the token values in foundry/flavors, or from the contract. Never from running the code under test.
//
// The interface these tests demand (the implementer builds it in src/core/proof.ts; see the report for the rulings needed):
//   renderProof(input: ProofInput): string          pure, deterministic
//   ProofInput = { master: string; upm: number;
//                  guides: { xHeight, capHeight, ascender, descender, overshoot: number };   // merged tokens of THAT master, resolved, font units
//                  glyphs: { name: string; advance: number; outline: Outline }[] }           // drawn left to right in this order
// The SVG markup the tests read (absolute path commands M L C Z only; one element per tag; attributes in double quotes):
//   <path class="glyph" data-glyph="NAME" fill-rule="evenodd|nonzero" d="...">     the outline, already placed in the row
//   <line class="guide" data-guide="baseline|x-height|cap-height|ascender|descender" x1 y1 x2 y2>   horizontal, spans the whole row
//   <text class="label" data-guide="..." x y>baseline</text>                        label text contains the guide's name
//   <rect class="overshoot" x y width height>                                        faint bands around baseline and x-height
//   <line class="origin" data-glyph="NAME" ...>   short vertical tick at the glyph's x = 0
//   <line class="advance" data-glyph="NAME" ...>  vertical line at x = advance
// Absolute SVG offsets (margins) are not specified by the contract, so every check is on differences between elements.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { bind, load, place, expand, resolveGlyph, format, type Bound } from "./index.ts";
import type { Outline, Contour, Segment } from "./contracts.ts";
import { NodeWorkspace } from "../../tools/node-workspace.ts";
import * as proofModule from "./proof.ts";

interface ProofInput {
  master: string; upm: number;
  guides: { xHeight: number; capHeight: number; ascender: number; descender: number; overshoot: number };
  glyphs: { name: string; advance: number; outline: Outline }[];
}
const renderProof = (proofModule as unknown as { renderProof(i: ProofInput): string }).renderProof;

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FONT = "first-slice";
const TOL = 0.011; // svg numbers may be rounded to two decimals

// ---------------------------------------------------------------- svg reading helpers
type Attrs = Record<string, any>; // any: indexing stays unchecked, the helpers assert what matters
const attrsOf = (s: string): Attrs => Object.fromEntries([...s.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1] as string, m[2]]));
function elements(svg: string, tag: string): any[] {
  const re = new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([^<]*)</${tag}>)`, "g");
  return [...svg.matchAll(re)].map((m) => ({ a: attrsOf(m[1] as string), text: m[2] ?? "" }));
}
const num = (s: string | undefined, what: string): number => {
  assert.ok(s !== undefined && s !== "" && Number.isFinite(Number(s)), `${what} is not a number: ${s}`);
  return Number(s);
};
const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= TOL, `${what}: got ${got}, want ${want}`);
const withClass = (svg: string, tag: string, cls: string) => elements(svg, tag).filter((e) => e.a.class === cls);

function guideLine(svg: string, name: string) {
  const l = withClass(svg, "line", "guide").filter((e) => e.a["data-guide"] === name);
  assert.equal(l.length, 1, `exactly one guide line for ${name}, got ${l.length}`);
  const y1 = num(l[0].a.y1, `${name} y1`), y2 = num(l[0].a.y2, `${name} y2`);
  assert.equal(y1, y2, `${name} guide is horizontal`);
  return { y: y1, x1: num(l[0].a.x1, "x1"), x2: num(l[0].a.x2, "x2") };
}
function glyphPath(svg: string, name: string) {
  const p = withClass(svg, "path", "glyph").filter((e) => e.a["data-glyph"] === name);
  assert.equal(p.length, 1, `exactly one path for glyph ${name}, got ${p.length}`);
  return p[0].a;
}
/** Subpaths of an absolute M/L/C/Z path as lists of points (control points included). */
function subpaths(d: string): any[] {
  const toks = d.match(/[MLCZ]|-?\d*\.?\d+(?:e-?\d+)?/gi) ?? [];
  const out: [number, number][][] = [];
  let cur: [number, number][] = [];
  let i = 0;
  while (i < toks.length) {
    const c = toks[i++]!.toUpperCase();
    if (c === "Z") continue;
    const n = c === "C" ? 6 : 2;
    assert.ok("MLC".includes(c), `unsupported path command ${toks[i - 1]}`);
    const v = toks.slice(i, i + n).map(Number);
    i += n;
    if (c === "M") { cur = []; out.push(cur); }
    for (let k = 0; k < n; k += 2) cur.push([v[k]!, v[k + 1]!]);
  }
  return out;
}
const area = (p: any[]) => p.reduce((s, [x, y], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + (x * y2 - x2 * y); }, 0) / 2;

// ---------------------------------------------------------------- hand-made outlines
const L = (x: number, y: number): Segment => ({ type: "line", to: [x, y] });
const poly = (id: string, pts: [number, number][]): Contour => ({ id, start: pts[0]!, segments: [...pts.slice(1), pts[0]!].map(([x, y]) => L(x, y)) });
// A: a counterclockwise rectangle x 100..300, y 0..500 (bbox width 200). B: ring, outer ccw square 0..400, inner (counter) cw square 100..300.
const A: Outline = { glyph: "A", master: "m", contours: [poly("r", [[100, 0], [300, 0], [300, 500], [100, 500]])] };
const B: Outline = {
  glyph: "B", master: "m",
  contours: [poly("outer", [[0, 0], [400, 0], [400, 400], [0, 400]]), poly("inner", [[100, 100], [100, 300], [300, 300], [300, 100]])],
};
const GUIDES = { xHeight: 500, capHeight: 700, ascender: 750, descender: -200, overshoot: 10 };
const HAND: ProofInput = { master: "m", upm: 1000, guides: GUIDES, glyphs: [{ name: "A", advance: 400, outline: A }, { name: "B", advance: 450, outline: B }] };

// ---------------------------------------------------------------- the contract on hand outlines
test("F02 renderProof is byte-identical for the same input, also for a deep copy", () => {
  const first = renderProof(HAND);
  assert.equal(typeof first, "string");
  assert.ok(first.trimStart().startsWith("<svg"), "output is an svg document");
  assert.equal(renderProof(HAND), first);
  assert.equal(renderProof(structuredClone(HAND)), first);
});

test("renderProof: one path per glyph, in the input order", () => {
  const svg = renderProof(HAND);
  assert.deepEqual(withClass(svg, "path", "glyph").map((p) => p.a["data-glyph"]), ["A", "B"]);
});

test("guides: one horizontal line per guide, y flipped (higher values have smaller svg y), distances from the baseline are the token values", () => {
  const svg = renderProof(HAND);
  const g: Record<string, any> = Object.fromEntries(["baseline", "x-height", "cap-height", "ascender", "descender"].map((n) => [n, guideLine(svg, n)]));
  // up is smaller y: svgY(v) = svgY(0) - v. x-height 500, cap 700, ascender 750, descender -200 (hand values above).
  near(g["baseline"].y - g["x-height"].y, 500, "baseline minus x-height");
  near(g["baseline"].y - g["cap-height"].y, 700, "baseline minus cap height");
  near(g["baseline"].y - g["ascender"].y, 750, "baseline minus ascender");
  near(g["baseline"].y - g["descender"].y, -200, "baseline minus descender (below the baseline: larger svg y)");
});

test("guides: lines span the whole row and are drawn before (behind) every glyph path", () => {
  const svg = renderProof(HAND);
  const o = withClass(svg, "line", "origin").map((e) => num(e.a.x1, "origin x"));
  const adv = withClass(svg, "line", "advance").map((e) => num(e.a.x1, "advance x"));
  for (const n of ["baseline", "x-height", "cap-height", "ascender", "descender"]) {
    const g = guideLine(svg, n);
    assert.ok(g.x1 <= Math.min(...o) && g.x2 >= Math.max(...adv), `${n} spans from the first origin to the last advance`);
    assert.ok(svg.indexOf(`data-guide="${n}"`) < svg.indexOf('class="glyph"'), `${n} is drawn behind the outlines`);
  }
  assert.ok(svg.indexOf('class="overshoot"') < svg.indexOf('class="glyph"'), "overshoot band is drawn behind the outlines");
});

test("guides: labels at the left edge, one per guide, naming the guide", () => {
  const svg = renderProof(HAND);
  const labels = withClass(svg, "text", "label");
  const origins = withClass(svg, "line", "origin").map((e) => num(e.a.x1, "origin x"));
  for (const n of ["baseline", "x-height", "cap-height", "ascender", "descender"]) {
    const t = labels.filter((e) => e.a["data-guide"] === n);
    assert.equal(t.length, 1, `one label for ${n}`);
    assert.ok(t[0].text.toLowerCase().includes(n), `label text "${t[0].text}" names ${n}`);
    assert.ok(num(t[0].a.x, "label x") <= Math.min(...origins), `${n} label sits at the left edge, not over the glyphs`);
    // at its line: within 0.05 upm (50 units) vertically
    assert.ok(Math.abs(num(t[0].a.y, "label y") - guideLine(svg, n).y) <= 50, `${n} label is next to its line`);
  }
});

test("overshoot: bands reach 10 units above the x-height and 10 units below the baseline (hand value overshoot = 10)", () => {
  const svg = renderProof(HAND);
  const base = guideLine(svg, "baseline").y;
  const bands = withClass(svg, "rect", "overshoot");
  assert.ok(bands.length >= 2, `bands around baseline and x-height, got ${bands.length}`);
  const tops = bands.map((b) => num(b.a.y, "y")), bottoms = bands.map((b) => num(b.a.y, "y") + num(b.a.height, "height"));
  near(base - Math.min(...tops), 500 + 10, "highest band edge is x-height + overshoot above the baseline");
  near(Math.max(...bottoms) - base, 10, "lowest band edge is overshoot below the baseline");
});

test("origin ticks and advance lines: glyph A origin x, advance x = origin + 400; glyph B advance = origin + 450", () => {
  const svg = renderProof(HAND);
  const at = (cls: string, g: string) => {
    const l = withClass(svg, "line", cls).filter((e) => e.a["data-glyph"] === g);
    assert.equal(l.length, 1, `one ${cls} line for ${g}`);
    assert.equal(l[0].a.x1, l[0].a.x2, `${cls} for ${g} is vertical`);
    return num(l[0].a.x1, `${cls} x`);
  };
  const oA = at("origin", "A"), oB = at("origin", "B");
  near(at("advance", "A") - oA, 400, "advance line of A");
  near(at("advance", "B") - oB, 450, "advance line of B");
});

test("layout: glyphs go left to right by bounding box with a 0.1 em gap (upm 1000, so 100 units)", () => {
  const svg = renderProof(HAND);
  const ox = (g: string) => num(withClass(svg, "line", "origin").find((e) => e.a["data-glyph"] === g)?.a.x1, `${g} origin`);
  // A's bbox is x 100..300, B's is x 0..400. Gap between A's right edge (oA + 300) and B's left edge (oB + 0) is 100.
  near(ox("B") + 0 - (ox("A") + 300), 100, "gap between bounding boxes");
  const pts = (g: string) => subpaths(glyphPath(svg, g).d).flat();
  near(Math.min(...pts("A").map((p) => p[0])) - ox("A"), 100, "A path left edge is origin + 100");
  near(Math.max(...pts("A").map((p) => p[0])) - ox("A"), 300, "A path right edge is origin + 300");
  near(Math.max(...pts("B").map((p) => p[0])) - ox("B"), 400, "B path right edge is origin + 400");
});

test("y flip: a point at font y = 500 is exactly 500 above the baseline line; font y = 0 lies on it", () => {
  const svg = renderProof(HAND);
  const base = guideLine(svg, "baseline").y;
  const ys = subpaths(glyphPath(svg, "A").d).flat().map((p) => p[1]);
  near(base - Math.min(...ys), 500, "top of A");
  near(base - Math.max(...ys), 0, "bottom of A");
  const xh = guideLine(svg, "x-height").y;
  near(Math.min(...ys), xh, "A is 500 tall, so its top meets the x-height line (500)");
});

test("rings: the counter is a hole, by evenodd or by opposite winding of the inner contour", () => {
  const svg = renderProof(HAND);
  const a = glyphPath(svg, "B");
  const subs = subpaths(a.d);
  assert.equal(subs.length, 2, "two subpaths, outer and counter");
  if (a["fill-rule"] === "evenodd") return;
  assert.ok(a["fill-rule"] === "nonzero" || a["fill-rule"] === undefined, "fill-rule is evenodd or nonzero");
  assert.ok(area(subs[0]) * area(subs[1]) < 0, "with nonzero fill the counter winds the opposite way to the outer");
});

test("different guide tokens give different guide positions and labels (taller x-height)", () => {
  const tall = { ...HAND, guides: { ...GUIDES, xHeight: 600 } };
  const a = renderProof(HAND), b = renderProof(tall);
  assert.notEqual(a, b);
  const d = (s: string) => guideLine(s, "baseline").y - guideLine(s, "x-height").y;
  near(d(a), 500, "x-height 500"); near(d(b), 600, "x-height 600");
  const lab = (s: string) => num(withClass(s, "text", "label").find((e) => e.a["data-guide"] === "x-height")?.a.y, "label y") - guideLine(s, "baseline").y;
  assert.ok(Math.abs(lab(a) - lab(b)) >= 99.9, "the x-height label moves with its line (by 100)");
});

test("no hard-coded guides: changing only the descender moves only that line", () => {
  const a = renderProof(HAND), b = renderProof({ ...HAND, guides: { ...GUIDES, descender: -300 } });
  near(guideLine(a, "baseline").y - guideLine(a, "descender").y, -200, "descender -200");
  near(guideLine(b, "baseline").y - guideLine(b, "descender").y, -300, "descender -300");
  near(guideLine(b, "baseline").y - guideLine(b, "x-height").y, 500, "x-height unchanged");
});

// ---------------------------------------------------------------- the sample font through load, bind, place, expand
const SAMPLE = await new NodeWorkspace(ROOT).readDocuments();
const fontDoc = parse(SAMPLE.find((f) => f.path === "fonts/first-slice.yaml")!.text).spec as { glyphs: string[]; masters: { name: string }[]; upm: number };
const GLYPHS = fontDoc.glyphs, MASTERS = fontDoc.masters.map((m) => m.name);
const TALL = { path: "flavors/tall.yaml", text: "apiVersion: typemason/v1alpha1\nkind: Flavor\nmetadata: { name: tall }\nspec:\n  type: Tuning\n  tokens:\n    x_height: 0.6 * upm\n" };

function bindFiles(files: { path: string; text: string }[]): Bound {
  const l = load(files, SCHEMA);
  assert.ok(l.project, `load failed:\n${l.diagnostics.map(format).join("\n")}`);
  const b = bind(l.project, FONT);
  assert.ok(b.bound, `bind failed:\n${b.diagnostics.map(format).join("\n")}`);
  return b.bound;
}
function outline(bound: Bound, glyph: string, master: string): Outline {
  const p = place(bound, glyph, master);
  assert.ok(p.skeleton, `place ${glyph}/${master}: ${p.diagnostics.map(format).join("; ")}`);
  const e = expand(p.skeleton);
  assert.ok(e.outline, `expand ${glyph}/${master}: ${e.diagnostics.map(format).join("; ")}`);
  return e.outline;
}
const bboxRight = (o: Outline) => Math.max(...o.contours.flatMap((c) => [c.start, ...c.segments.map((s) => s.to)]).map((p) => p[0]));

function proofOf(bound: Bound, master: string): string {
  const tok = resolveGlyph(bound, "H", master).values?.tokens;
  assert.ok(tok, "tokens resolve");
  const outlines = GLYPHS.map((g) => ({ g, o: outline(bound, g, master) })).filter((x) => x.o.contours.length > 0);
  return renderProof({
    master, upm: fontDoc.upm,
    guides: { xHeight: tok.x_height!.v, capHeight: tok.cap_height!.v, ascender: tok.ascender!.v, descender: tok.descender!.v, overshoot: tok.overshoot!.v },
    glyphs: outlines.map(({ g, o }) => ({ name: g, advance: bboxRight(o), outline: o })), // advance is a placeholder until M3 spacing
  });
}

// Contour-level shape: per contour, the point count and the segment types in order.
const shapeOf = (o: Outline) => o.contours.map((c) => ({ points: 1 + c.segments.reduce((n, s) => n + (s.type === "line" ? 1 : 3), 0), types: c.segments.map((s) => s.type).join(",") }));
/** Problems between a reference outline and another, in words; empty means compatible. */
function incompatibilities(ref: Outline, o: Outline): string[] {
  const a = shapeOf(ref), b = shapeOf(o);
  if (a.length !== b.length) return [`contour count ${a.length} vs ${b.length}`];
  return a.flatMap((x, i) => [
    ...(x.points !== b[i]!.points ? [`contour ${i}: points ${x.points} vs ${b[i]!.points}`] : []),
    ...(x.types !== b[i]!.types ? [`contour ${i}: segment types ${x.types} vs ${b[i]!.types}`] : []),
  ]);
}

test("the sample font has the expected shape: 10 glyphs, 4 masters", () => {
  assert.equal(GLYPHS.length, 10);
  assert.deepEqual(MASTERS, ["regular", "bold", "condensed", "bold-condensed"]);
});

test("F01 every glyph of the font gives the same contours, point counts and segment types in every master", () => {
  const bound = bindFiles(SAMPLE);
  let contours = 0;
  for (const g of GLYPHS) {
    const ref = outline(bound, g, MASTERS[0]!);
    contours += ref.contours.length;
    for (const m of MASTERS.slice(1)) assert.deepEqual(incompatibilities(ref, outline(bound, g, m)), [], `${g}: ${MASTERS[0]!} vs ${m}`);
  }
  assert.ok(contours >= 10, `not vacuous: ${contours} contours were compared`);
});

test("F01 negative control: the comparison reports a hand-broken pair (contour count, point count, segment type, order)", () => {
  const sq = poly("a", [[0, 0], [10, 0], [10, 10], [0, 10]]);              // 4 line segments, 5 points counting the start
  const tri = poly("a", [[0, 0], [10, 0], [0, 10]]);                       // 3 line segments
  const curved: Contour = { id: "a", start: [0, 0], segments: [{ type: "curve", c1: [1, 0], c2: [2, 0], to: [3, 0] }, L(3, 3), L(0, 3), L(0, 0)] };
  const lineFirst: Contour = { id: "a", start: [0, 0], segments: [L(3, 0), { type: "curve", c1: [3, 1], c2: [3, 2], to: [3, 3] }, L(0, 3), L(0, 0)] };
  const o = (...c: Contour[]): Outline => ({ glyph: "g", master: "m", contours: c });
  assert.deepEqual(incompatibilities(o(sq), o(structuredClone(sq))), [], "identical outlines are compatible");
  assert.ok(incompatibilities(o(sq), o(sq, sq)).length > 0, "different contour count is reported");
  assert.ok(incompatibilities(o(sq), o(tri)).length > 0, "different point count is reported");
  assert.ok(incompatibilities(o(curved), o(poly("a", [[0, 0], [3, 0], [3, 3], [0, 3]]))).length > 0, "line where a curve was is reported");
  assert.ok(incompatibilities(o(curved), o(lineFirst)).length > 0, "same segment types in a different order are reported");
  assert.ok(incompatibilities(o(sq, tri), o(tri, sq)).length > 0, "swapped contour order is reported");
});

test("F02 two full runs of load, bind, place, expand and render are byte-identical, for every master", () => {
  const a = bindFiles(SAMPLE), b = bindFiles(SAMPLE);
  for (const m of MASTERS) assert.equal(proofOf(a, m), proofOf(b, m), m);
});

test("sample font proof: guides sit at the token values of the master (regular: x-height 0.52 * 1000)", () => {
  // Layers base then grotesque; grotesque sets x_height to 0.52 * upm = 520. From base: cap_height = 1.4 * 520 = 728,
  // ascender = 1.46 * 520 = 759.2, descender = -0.42 * 520 = -218.4, overshoot = 0.022 * 520 = 11.44.
  const svg = proofOf(bindFiles(SAMPLE), "regular");
  const base = guideLine(svg, "baseline").y;
  near(base - guideLine(svg, "x-height").y, 520, "x-height");
  near(base - guideLine(svg, "cap-height").y, 728, "cap height");
  near(base - guideLine(svg, "ascender").y, 759.2, "ascender");
  near(base - guideLine(svg, "descender").y, -218.4, "descender");
  const bands = withClass(svg, "rect", "overshoot");
  near(base - Math.min(...bands.map((b) => num(b.a.y, "y"))), 520 + 11.44, "highest overshoot edge");
  near(Math.max(...bands.map((b) => num(b.a.y, "y") + num(b.a.height, "height"))) - base, 11.44, "lowest overshoot edge");
});

test("sample font proof: a master whose merged x_height differs gets its own guides (tall layer: 0.6 * 1000 = 600)", () => {
  // The tall flavor is added to the bold master only. Then x_height = 600, cap = 1.4 * 600 = 840, ascender = 1.46 * 600 = 876,
  // descender = -0.42 * 600 = -252, overshoot = 0.022 * 600 = 13.2. Regular keeps 520 (the sample's x-height is the same in
  // every master, so the master difference has to be made here).
  const edited = SAMPLE.map((f) => f.path === "fonts/first-slice.yaml"
    ? { ...f, text: f.text.replace("layers: [bold] }", "layers: [bold, tall] }") } : f).concat(TALL);
  assert.ok(edited.find((f) => f.path === "fonts/first-slice.yaml")!.text.includes("[bold, tall]"), "stale edit");
  const bound = bindFiles(edited);
  const reg = proofOf(bound, "regular"), bold = proofOf(bound, "bold");
  const d = (s: string, n: string) => guideLine(s, "baseline").y - guideLine(s, n).y;
  near(d(reg, "x-height"), 520, "regular x-height"); near(d(bold, "x-height"), 600, "bold x-height");
  near(d(bold, "cap-height"), 840, "bold cap height"); near(d(bold, "ascender"), 876, "bold ascender"); near(d(bold, "descender"), -252, "bold descender");
  near(d(reg, "cap-height"), 728, "regular cap height");
  assert.notEqual(reg, bold);
});

test("sample font proof: the O ring draws a hole and every drawn glyph appears once", () => {
  const svg = proofOf(bindFiles(SAMPLE), "regular");
  const o = glyphPath(svg, "O");
  const subs = subpaths(o.d);
  assert.ok(subs.length >= 2, "O has an outer contour and a counter");
  if (o["fill-rule"] !== "evenodd") assert.ok(area(subs[0]) * area(subs[1]) < 0, "nonzero fill: counter winds opposite to the outer");
  const names = withClass(svg, "path", "glyph").map((p) => p.a["data-glyph"]);
  assert.equal(new Set(names).size, names.length, "no glyph twice");
  for (const g of ["H", "O", "a", "e", "n", "o", "s", "v"]) assert.ok(names.includes(g), `glyph ${g} is drawn`);
});

test("renderProof (arbiter addition, ruling 6 on #34): every number in the SVG has at most 3 decimals and no -0", () => {
  const third: Outline = { glyph: "T", master: "m", contours: [poly("t", [[100 / 3, 0], [300 / 7, 0], [300 / 7, 500 / 3], [100 / 3, 500 / 3]])] };
  const svg = renderProof({ ...HAND, glyphs: [{ name: "T", advance: 1000 / 3, outline: third }] });
  const nums = svg.replace(/<text[^>]*>[^<]*<\/text>/g, "").match(/-?\d+\.\d+/g) ?? [];
  assert.ok(nums.length > 10, "the svg has decimal numbers to check");
  for (const s of nums) assert.ok(/^-?\d+(\.\d{1,3})?$/.test(s), `too many decimals: ${s}`);
  assert.ok(nums.some((s) => /\.\d{3}$/.test(s)), "values are kept to 3 decimals, not fewer");
  assert.ok(!/(^|[^\d.])-0(?![\d.])/.test(svg.replace(/<text[^>]*>[^<]*<\/text>/g, "")), "-0 is written as 0");
});
