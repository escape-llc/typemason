// Independent tests for issue #55 (M3b): `buildFont` and `exportFont`, the second renderer over the model (UFO 3 and a designspace).
// Contract: issue #55 body (draft 1), items 1-8; SPEC.md sections 8, 9, 14. External references: the UFO 3 specification
// (metainfo.plist, fontinfo.plist, layercontents.plist, lib.plist with public.glyphOrder, glyphs/contents.plist, glif format 2,
// the userNameToFileName rules of the reference implementation) and the designspace format 4.1.
// Written without reading any implementation (none exists). Expected values come from the specifications above and from hand arithmetic
// on a small synthetic Font ("tiny") whose numbers are shown in comments.
//
// INTERFACE THE IMPLEMENTER MUST BUILD (src/core/export.ts or similar, exported from src/core/index.ts):
//   buildFont(bound: Bound): { built?: Built; diagnostics: Diagnostic[] }
//   exportFont(bound: Bound, built: Built): { files: { path: string; text: string }[]; diagnostics: Diagnostic[] }
//
// Method. Plists, glifs and the designspace are parsed by a small XML reader in this file (which also checks well-formedness), and the
// expected structure is compared to it. Where the contract fixes the text (plist headers, layercontents, contents.plist, one whole glif)
// the exact bytes are compared. The two layout choices the contract leaves open are the constants INDENT_PLIST and INDENT_GLIF below:
// they are one line each to flip if the arbiter rules otherwise. See the questions in the Step 1 report.
//
// The tiny world. upm 1000, flavor `tk` (Style) gives u = 10 (0.01 * upm), x_height = upm * 1011 / 2000 = 505.5 (rounds half up to 506),
// cap_height = 0.7 * upm = 700, ascender = 0.74 * upm = 740, descender = 0 - upm * 421 / 2000 = -210.5 (half up: -210),
// line_gap = upm * 21 / 2000 = 10.5 (half up: 11). The bold master adds the Tuning flavor `wd`: ascender 0.75 * upm = 750.
// The sample parts (stem, ring) and the sample flavor `base` are used; the sample glyphs are not (the tiny world defines its own).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";

// ---------------------------------------------------------------- the API (the contract, section 1 and 2)
type Pt = readonly [number, number];
type Seg = { type: "line"; to: Pt } | { type: "curve"; c1: Pt; c2: Pt; to: Pt };
interface Contour { id: string; start: Pt; segments: Seg[] }
interface Outline { glyph: string; master: string; contours: Contour[] }
interface Spaced extends Outline { advance: number; anchors: Record<string, Pt> }
interface Built { masters: { name: string; location: Record<string, number>; glyphs: Spaced[] }[] }
interface Span { file: string; line: number; col: number; endLine: number; endCol: number }
interface Diag { severity: "error" | "warning"; span: Span; doc: string; path: string; text: string; message: string }
type F = { path: string; text: string };
type OutFile = { path: string; text: string };
interface Core {
  load(files: F[], schema: unknown): { project?: any; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  place(bound: unknown, glyph: string, master: string): { skeleton?: unknown; diagnostics: Diag[] };
  expand(skeleton: unknown): { outline?: Outline; diagnostics: Diag[] };
  space(bound: unknown, outline: Outline): { spaced?: Spaced; diagnostics: Diag[] };
  buildFont(bound: unknown): { built?: Built; diagnostics: Diag[] };
  exportFont(bound: unknown, built: Built): { files: OutFile[]; diagnostics: Diag[] };
  format(d: Diag): string;
}
const core = raw as unknown as Core;

// ---------------------------------------------------------------- layout choices the contract leaves open (see questions Q1, Q2)
const INDENT_PLIST = "\t"; // Apple property lists and fontTools/ufoLib write tabs
const INDENT_GLIF = "  "; // glifLib's XML writer uses two spaces

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const readDir = (d: string): F[] => {
  const names = readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort();
  if (names.length === 0) throw new Error(`vacuous: directory ${d} is empty`);
  return names.map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") }));
};
const PARTS_AND_FLAVORS: F[] = [...readDir("parts"), ...readDir("filters"), ...readDir("flavors")];
const FULL_SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap(readDir);

const errorsOf = (ds: Diag[]) => ds.filter((d) => d.severity === "error");
const show = (ds: Diag[]) => ds.map((d) => core.format(d)).join("\n");
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;

// ---------------------------------------------------------------- the tiny world
const TK =
  hdr("Flavor", "tk") +
  "  type: Style\n  tokens:\n    u: 0.01 * upm\n    x_height: upm * 1011 / 2000\n    cap_height: 0.7 * upm\n    ascender: 0.74 * upm\n" +
  "    descender: 0 - upm * 421 / 2000\n    line_gap: upm * 21 / 2000\n    stemw: 10 * u\n  sides:\n    sb: 5 * u\n";
const WD = hdr("Flavor", "wd") + "  type: Tuning\n  tokens:\n    ascender: 0.75 * upm\n    stemw: 16 * u\n";
const GLYPH_DOCS: Record<string, string> = {
  ".notdef": "  use: []\n  advance: 4 * u\n",
  space: "  unicodes: [U+0020, U+00A0]\n  use: []\n  advance: 25 * u\n",
  A: "  unicodes: [U+0041]\n  use: []\n  advance: 20 * u\n",
  I: "  unicodes: [U+0049, U+1D400]\n  use:\n    - { id: s, part: stem, with: { height: 70 * u, weight: stemw } }\n  spacing: { left: sb, right: sb }\n",
  O: "  unicodes: [U+004F]\n  use:\n    - { id: ring, part: ring, with: { width: 80 * u, height: 100 * u, side: stemw, cap: stemw } }\n  spacing: { left: sb, right: sb }\n  anchors: { top: [40 * u, 100 * u] }\n",
  con: "  use: []\n  advance: 3 * u\n",
};
const TINY_ORDER = [".notdef", "space", "A", "I", "O", "con"];
const docFile = (name: string) => (name === ".notdef" ? "glyphs/notdef.yaml" : `glyphs/${name}.yaml`);

interface WorldOpts { version?: string; family?: string; vendor?: string | null; order?: string[]; glyphs?: Record<string, string>; mutate?: (project: any) => void }
function tiny(o: WorldOpts = {}) {
  const docs = { ...GLYPH_DOCS, ...(o.glyphs ?? {}) };
  const order = o.order ?? TINY_ORDER;
  const vendor = o.vendor === null ? "" : `  vendorId: ${JSON.stringify(o.vendor ?? "TMSN")}\n`;
  const font =
    hdr("Font", "tiny") +
    `  family: ${JSON.stringify(o.family ?? "Tiny Family")}\n  version: ${JSON.stringify(o.version ?? "1.234")}\n${vendor}  upm: 1000\n  layers: [base, tk]\n` +
    `  glyphs: [${order.join(", ")}]\n  axes:\n    - { tag: wght, name: Weight, min: 400, default: 400, max: 700 }\n  defaultMaster: regular\n` +
    `  masters:\n    - { name: regular, location: { wght: 400 }, layers: [] }\n    - { name: bold, location: { wght: 700 }, layers: [wd] }\n` +
    `  instances:\n    - { name: Regular, location: { wght: 400 } }\n    - { name: Bold, location: { wght: 700 } }\n`;
  const files: F[] = [
    ...PARTS_AND_FLAVORS,
    { path: "flavors/tk.yaml", text: TK },
    { path: "flavors/wd.yaml", text: WD },
    ...Object.keys(docs).map((n) => ({ path: docFile(n), text: hdr("Glyph", n) + docs[n]! })),
    { path: "fonts/tiny.yaml", text: font },
  ];
  return bindWorld(files, "tiny", o.mutate);
}
function bindWorld(files: F[], font: string, mutate?: (project: any) => void) {
  const l = core.load(files, SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  mutate?.(l.project);
  const b = core.bind(l.project, font);
  assert.deepEqual(errorsOf([...l.diagnostics, ...b.diagnostics]), [], `the test input must bind:\n${show(b.diagnostics)}`);
  assert.ok(b.bound, "a Bound exists");
  return { files, bound: b.bound! };
}
const fontDoc = (project: any, name: string) => project.index.get(`Font/${name}`);

// ---------------------------------------------------------------- a small XML reader (also checks well-formedness)
interface XNode { tag: string; attrs: Record<string, string>; kids: XNode[]; text: string }
function decode(s: string, what: string): string {
  assert.ok(!/&(?!(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9A-Fa-f]+);)/.test(s), `bare & in ${what}: ${s}`);
  return s.replace(/&(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9A-Fa-f]+);/g, (_m, e: string) =>
    ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e] ?? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
}
function parseXml(src: string): XNode {
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/g;
  const stack: XNode[] = [{ tag: "#root", attrs: {}, kids: [], text: "" }];
  let pos = 0, m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    assert.equal(m.index, pos, `malformed XML near offset ${pos}: ${JSON.stringify(src.slice(pos, pos + 40))}`);
    pos = re.lastIndex;
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) {
      assert.equal(top.tag, m[1], `mismatched closing tag </${m[1]}> for <${top.tag}>`);
      stack.pop();
    } else if (m[2] !== undefined) {
      const attrs: Record<string, string> = {};
      for (const a of m[3]!.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        assert.ok(!(a[1]! in attrs), `duplicate attribute ${a[1]}`);
        attrs[a[1]!] = decode(a[2] ?? a[3] ?? "", `attribute ${a[1]}`);
      }
      const n: XNode = { tag: m[2], attrs, kids: [], text: "" };
      top.kids.push(n);
      if (m[4] !== "/") stack.push(n);
    } else if (m[5] !== undefined) {
      if (m[5].trim() !== "") top.text += decode(m[5], "text");
    }
  }
  assert.equal(pos, src.length, "trailing unparsed XML");
  assert.equal(stack.length, 1, `unclosed element <${stack[stack.length - 1]!.tag}>`);
  assert.equal(stack[0]!.kids.length, 1, "exactly one root element");
  return stack[0]!.kids[0]!;
}
const kidsOf = (n: XNode, tag: string) => n.kids.filter((k) => k.tag === tag);

// plists: a dict is a Record, an array is an array, integer is a number, real is { real }.
type PV = string | number | boolean | { real: number } | PV[] | { [k: string]: PV };
function pv(n: XNode): PV {
  switch (n.tag) {
    case "string": return n.text;
    case "integer": assert.match(n.text, /^-?[0-9]+$/, "integer element holds an integer"); return Number(n.text);
    case "real": return { real: Number(n.text) };
    case "true": return true;
    case "false": return false;
    case "array": return n.kids.map(pv);
    case "dict": {
      assert.equal(n.kids.length % 2, 0, "dict has key/value pairs");
      const o: Record<string, PV> = {};
      for (let i = 0; i < n.kids.length; i += 2) {
        assert.equal(n.kids[i]!.tag, "key");
        o[n.kids[i]!.text] = pv(n.kids[i + 1]!);
      }
      return o;
    }
    default: throw new assert.AssertionError({ message: `unexpected plist element <${n.tag}>` });
  }
}
function readPlist(text: string): { value: PV; topKeys: string[] } {
  const root = parseXml(text);
  assert.equal(root.tag, "plist");
  assert.equal(root.attrs.version, "1.0");
  assert.equal(root.kids.length, 1);
  const top = root.kids[0]!;
  return { value: pv(top), topKeys: top.tag === "dict" ? top.kids.filter((k) => k.tag === "key").map((k) => k.text) : [] };
}
const PLIST_HEAD =
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n`;
const plistText = (body: string) => `${PLIST_HEAD}${body}</plist>\n`;

// glifs
interface GPoint { x: number; y: number; type: string; smooth?: string }
interface Glif { name: string; format: string; advance: number | undefined; unicodes: string[]; anchors: { x: number; y: number; name: string }[]; contours: GPoint[][]; childOrder: string[]; hasOutlineElement: boolean }
function readGlif(text: string): Glif {
  const g = parseXml(text);
  assert.equal(g.tag, "glyph");
  const adv = kidsOf(g, "advance")[0];
  const out = kidsOf(g, "outline")[0];
  return {
    name: g.attrs.name!,
    format: g.attrs.format!,
    advance: adv ? Number(adv.attrs.width) : undefined,
    unicodes: kidsOf(g, "unicode").map((u) => u.attrs.hex!),
    anchors: kidsOf(g, "anchor").map((a) => ({ x: Number(a.attrs.x), y: Number(a.attrs.y), name: a.attrs.name! })),
    contours: out ? kidsOf(out, "contour").map((c) => c.kids.map((p) => {
      assert.equal(p.tag, "point");
      return { x: Number(p.attrs.x), y: Number(p.attrs.y), type: p.attrs.type ?? "offcurve", ...(p.attrs.smooth !== undefined ? { smooth: p.attrs.smooth } : {}) };
    })) : [],
    childOrder: g.kids.map((k) => k.tag),
    hasOutlineElement: !!out,
  };
}

// ---------------------------------------------------------------- oracles written from the specifications
/** UFO 3 userNameToFileName (reference implementation rules), for ASCII glyph names. Glif suffix included. */
function ufoFileName(name: string): string {
  const illegal = new Set('"*+/:<>?[\\]|'.split(""));
  const reserved = new Set(["con", "prn", "aux", "nul", "clock$", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((i) => [`com${i}`, `lpt${i}`])]);
  let out = "";
  for (const c of name) {
    const code = c.charCodeAt(0);
    if (code < 32 || code === 127 || illegal.has(c)) out += "_";
    else if (c !== c.toLowerCase()) out += c + "_";
    else out += c;
  }
  if (out.startsWith(".")) out = "_" + out.slice(1);
  out = out.split(".").map((p) => (reserved.has(p.toLowerCase()) ? "_" + p : p)).join(".");
  return out + ".glif";
}
/** The contract's segment mapping (item 5): line -> line; curve -> offcurve, offcurve, curve. One run of points per segment, closing point last. */
function expectedPoints(c: Contour): GPoint[] {
  return c.segments.flatMap((s): GPoint[] =>
    s.type === "line"
      ? [{ x: s.to[0], y: s.to[1], type: "line" }]
      : [{ x: s.c1[0], y: s.c1[1], type: "offcurve" }, { x: s.c2[0], y: s.c2[1], type: "offcurve" }, { x: s.to[0], y: s.to[1], type: "curve" }]);
}

// ---------------------------------------------------------------- hand-built Built for the tiny world (numbers chosen by hand)
const L = (x: number, y: number): Seg => ({ type: "line", to: [x, y] });
const C = (a: number, b: number, c: number, d: number, e: number, f: number): Seg => ({ type: "curve", c1: [a, b], c2: [c, d], to: [e, f] });
const ct = (id: string, sx: number, sy: number, ...segments: Seg[]): Contour => ({ id, start: [sx, sy], segments });
/** `w` is the stem width of I: 100 in regular, 160 in bold (stemw = 10 * u and 16 * u). */
function tinyGlyphs(master: string, w: number): Spaced[] {
  const mk = (glyph: string, advance: number, contours: Contour[], anchors: Record<string, Pt> = {}): Spaced => ({ glyph, master, contours, advance, anchors });
  return [
    mk(".notdef", 40, []),
    mk("space", 250, []),
    // Two overlapping squares (item 7: not merged) and two anchors given in non-alphabetical order (top before bottom).
    mk("A", 200, [ct("a", 0, 0, L(100, 0), L(100, 100), L(0, 100), L(0, 0)), ct("b", 50, 50, L(150, 50), L(150, 150), L(50, 150), L(50, 50))], { top: [100, 150], bottom: [100, 0] }),
    // Stem of width w at lsb 50: x 50..50+w, y 0..700, advance w + 100 (the pipeline gives exactly this for the sample stem; checked in the buildFont test).
    mk("I", w + 100, [ct("s", 50 + w, 0, L(50 + w, 700), L(50, 700), L(50, 0), L(50 + w, 0))]),
    // Curves: contour o has 8 points (3 + 1 + 3 + 1) and contour i has 3.
    mk("O", 300, [
      ct("o", 100, 0, C(160, 0, 200, 40, 200, 100), L(200, 300), C(200, 360, 160, 400, 100, 400), L(100, 0)),
      ct("i", 130, 100, L(130, 300), L(170, 300), L(130, 100)),
    ], { top: [150, 400] }),
    mk("con", 30, []),
  ];
}
const tinyBuilt = (): Built => ({
  masters: [
    { name: "regular", location: { wght: 400 }, glyphs: tinyGlyphs("regular", 100) },
    { name: "bold", location: { wght: 700 }, glyphs: tinyGlyphs("bold", 160) },
  ],
});
const deepFreeze = <T>(x: T): T => { if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.values(x).forEach(deepFreeze); Object.freeze(x); } return x; };

function exported(bound: unknown, built: Built) {
  const r = core.exportFont(bound, built);
  assert.deepEqual(errorsOf(r.diagnostics), [], `exportFont must succeed:\n${show(r.diagnostics)}`);
  const by = new Map(r.files.map((f) => [f.path, f.text]));
  assert.equal(by.size, r.files.length, "no path appears twice");
  const get = (p: string) => { const t = by.get(p); assert.ok(t !== undefined, `file ${p} exists; have:\n${[...by.keys()].join("\n")}`); return t!; };
  return { ...r, by, get };
}
const TW = tiny();
let tinyExportMemo: ReturnType<typeof exported> | undefined;
const TINY_EXPORT = {
  get files() { return (tinyExportMemo ??= exported(TW.bound, tinyBuilt())).files; },
  get diagnostics() { return (tinyExportMemo ??= exported(TW.bound, tinyBuilt())).diagnostics; },
  get(p: string) { return (tinyExportMemo ??= exported(TW.bound, tinyBuilt())).get(p); },
};

// ================================================================ item 1: buildFont
test("E-build 1: every Font glyph in every master, in Font order, with the master's name and location", () => {
  const r = core.buildFont(TW.bound);
  assert.deepEqual(errorsOf(r.diagnostics), [], show(r.diagnostics));
  assert.ok(r.built, "a Built exists when there are no errors");
  assert.deepEqual(r.built!.masters.map((m) => m.name), ["regular", "bold"]);
  assert.deepEqual(r.built!.masters.map((m) => m.location), [{ wght: 400 }, { wght: 700 }]);
  for (const m of r.built!.masters) {
    assert.deepEqual(m.glyphs.map((g) => g.glyph), TINY_ORDER, `glyph order in ${m.name}`);
    assert.ok(m.glyphs.every((g) => g.master === m.name), "each glyph carries its master");
  }
});
test("E-build 1: each result equals place, expand, space run by hand (the loop the proof had)", () => {
  const r = core.buildFont(TW.bound);
  assert.ok(r.built);
  for (const m of r.built!.masters) for (const g of m.glyphs) {
    const p = core.place(TW.bound, g.glyph, m.name);
    const e = core.expand(p.skeleton);
    const s = core.space(TW.bound, e.outline!);
    assert.ok(s.spaced, `${g.glyph}/${m.name} spaces`);
    assert.deepEqual(g, s.spaced, `${g.glyph} in ${m.name}`);
  }
});
test("E-build 1: hand arithmetic on the pipeline result (I is a 100 wide stem at lsb 50 in regular, 160 wide in bold)", () => {
  // stem width w = stemw = 10u = 100 (regular) or 16u = 160 (bold); lsb = sb = 5u = 50; advance = 50 + w + 50.
  const r = core.buildFont(TW.bound);
  const xs = (g: Spaced) => g.contours.flatMap((c) => [c.start, ...c.segments.map((s) => s.to)]).map((p) => p[0]);
  const ys = (g: Spaced) => g.contours.flatMap((c) => [c.start, ...c.segments.map((s) => s.to)]).map((p) => p[1]);
  for (const [i, w] of [[0, 100], [1, 160]] as const) {
    const g = r.built!.masters[i]!.glyphs.find((x) => x.glyph === "I")!;
    assert.equal(Math.min(...xs(g)), 50);
    assert.equal(Math.max(...xs(g)), 50 + w);
    assert.equal(Math.min(...ys(g)), 0);
    assert.equal(Math.max(...ys(g)), 700);
    assert.equal(g.advance, w + 100);
  }
  // advance glyphs: space 25u = 250, .notdef 4u = 40, con 3u = 30
  const sp = r.built!.masters[0]!.glyphs;
  assert.deepEqual(sp.filter((g) => ["space", ".notdef", "con"].includes(g.glyph)).map((g) => [g.glyph, g.advance]), [[".notdef", 40], ["space", 250], ["con", 30]]);
});
test("E-build 1: structure is the same in every master (contours, segment types, in the same order) while coordinates differ", () => {
  const r = core.buildFont(TW.bound);
  const sig = (g: Spaced) => g.contours.map((c) => c.segments.map((s) => s.type).join(","));
  const [a, b] = r.built!.masters;
  for (let i = 0; i < a!.glyphs.length; i++) assert.deepEqual(sig(a!.glyphs[i]!), sig(b!.glyphs[i]!), a!.glyphs[i]!.glyph);
  assert.notDeepEqual(a!.glyphs[3]!.contours, b!.glyphs[3]!.contours, "bold I is wider than regular I");
  assert.ok(a!.glyphs.find((g) => g.glyph === "O")!.contours.some((c) => c.segments.some((s) => s.type === "curve")), "O has curves");
});
test("E-build 1: all problems are reported, not only the first; built is absent", () => {
  // Two glyphs with spacing but no outline: each is an error in each master (SPEC section 8: an empty outline with no `advance`).
  const empty = "  use: []\n  spacing: { left: sb, right: sb }\n";
  const w = tiny({ glyphs: { N1: empty, N2: empty }, order: [...TINY_ORDER, "N1", "N2"] });
  const r = core.buildFont(w.bound);
  assert.equal(r.built, undefined, "no Built when a glyph failed");
  const docs = new Set(errorsOf(r.diagnostics).map((d) => d.doc));
  assert.ok(docs.has("Glyph/N1") && docs.has("Glyph/N2"), `both bad glyphs are reported, got ${[...docs].join(", ")}:\n${show(r.diagnostics)}`);
});
test("E-build 1: does not throw and does not change its input", () => {
  const before = JSON.stringify(TW.bound);
  core.buildFont(TW.bound);
  assert.equal(JSON.stringify(TW.bound), before);
  assert.throws(() => core.buildFont({}), /Bound|bind/, "a non-Bound is refused like every other stage");
});

// ================================================================ item 2: shape of the output
test("E-out 2: paths are relative to build/<font>/ and follow ufo/<master>.ufo and <font>.designspace", () => {
  const paths = TINY_EXPORT.files.map((f) => f.path);
  assert.ok(paths.includes("tiny.designspace"));
  for (const m of ["regular", "bold"]) assert.ok(paths.some((p) => p.startsWith(`ufo/${m}.ufo/`)), m);
  assert.ok(paths.every((p) => p === "tiny.designspace" || /^ufo\/(regular|bold)\.ufo\//.test(p)), paths.join("\n"));
  assert.ok(paths.every((p) => !p.startsWith("/") && !p.includes("..") && !p.includes("\\") && !/^[A-Za-z]:/.test(p)), "relative, forward slashes");
});
test("E-out 2: files are sorted by path (code-unit order)", () => {
  const paths = TINY_EXPORT.files.map((f) => f.path);
  assert.deepEqual(paths, [...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
});
test("E-out 2: every text uses \\n, ends with exactly one trailing newline, and has no BOM and no CR", () => {
  for (const f of TINY_EXPORT.files) {
    assert.ok(f.text.endsWith("\n") && !f.text.endsWith("\n\n"), `${f.path} ends with one newline`);
    assert.ok(!f.text.includes("\r"), `${f.path} has no CR`);
    assert.ok(!f.text.startsWith("\uFEFF"), `${f.path} has no BOM`);
    assert.ok(f.text.startsWith("<?xml"), `${f.path} is XML`);
  }
});
test("E-out 2: deterministic. The same input twice gives byte-identical files (and a fresh build gives the same again)", () => {
  const a = core.exportFont(TW.bound, tinyBuilt());
  const b = core.exportFont(TW.bound, tinyBuilt());
  assert.deepEqual(a.files, b.files);
  assert.equal(JSON.stringify(a.files), JSON.stringify(b.files));
  const x = core.buildFont(TW.bound), y = core.buildFont(TW.bound);
  assert.equal(JSON.stringify(core.exportFont(TW.bound, x.built!).files), JSON.stringify(core.exportFont(TW.bound, y.built!).files));
});
test("E-out 2: exportFont does not mutate its input (a deep-frozen Built still exports)", () => {
  const built = deepFreeze(tinyBuilt());
  const copy = structuredClone(built);
  const r = core.exportFont(TW.bound, built);
  assert.deepEqual(errorsOf(r.diagnostics), [], show(r.diagnostics));
  assert.deepEqual(built, copy);
});
// ================================================================ item 3: the UFO files and plists
const UFO_FILES = ["fontinfo.plist", "glyphs/contents.plist", "layercontents.plist", "lib.plist", "metainfo.plist"];
test("E-ufo 3: each master has exactly the UFO 3 files and one glif per glyph, nothing else", () => {
  for (const m of ["regular", "bold"]) {
    const mine = TINY_EXPORT.files.map((f) => f.path).filter((p) => p.startsWith(`ufo/${m}.ufo/`)).map((p) => p.slice(`ufo/${m}.ufo/`.length));
    const expected = [...UFO_FILES, ...TINY_ORDER.map((n) => `glyphs/${ufoFileName(n)}`)].sort();
    assert.deepEqual([...mine].sort(), expected, m);
  }
});
test("E-ufo 3: metainfo.plist has a creator string and formatVersion 3 (an integer)", () => {
  const { value, topKeys } = readPlist(TINY_EXPORT.get("ufo/regular.ufo/metainfo.plist"));
  assert.deepEqual(topKeys, ["creator", "formatVersion"]);
  const v = value as Record<string, PV>;
  assert.equal(typeof v.creator, "string");
  assert.ok((v.creator as string).length > 0);
  assert.strictEqual(v.formatVersion, 3);
  // exact text, with the creator the writer chose
  const creator = v.creator as string;
  assert.equal(
    TINY_EXPORT.get("ufo/regular.ufo/metainfo.plist"),
    plistText(`<dict>\n${INDENT_PLIST}<key>creator</key>\n${INDENT_PLIST}<string>${creator.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</string>\n${INDENT_PLIST}<key>formatVersion</key>\n${INDENT_PLIST}<integer>3</integer>\n</dict>\n`));
});
test("E-ufo 3: layercontents.plist names the one default layer `public.default` in directory `glyphs` (exact text)", () => {
  for (const m of ["regular", "bold"])
    assert.equal(
      TINY_EXPORT.get(`ufo/${m}.ufo/layercontents.plist`),
      plistText(`<array>\n${INDENT_PLIST}<array>\n${INDENT_PLIST.repeat(2)}<string>public.default</string>\n${INDENT_PLIST.repeat(2)}<string>glyphs</string>\n${INDENT_PLIST}</array>\n</array>\n`));
});
test("E-ufo 3: glyphs/contents.plist maps each glyph name to its file, keys sorted (exact text)", () => {
  // ufoFileName: .notdef -> _notdef.glif, A -> A_.glif, I -> I_.glif, O -> O_.glif; keys in code-unit order: ".notdef" "A" "I" "O" "con" "space".
  const t = INDENT_PLIST;
  const pair = (k: string, v: string) => `${t}<key>${k}</key>\n${t}<string>${v}</string>\n`;
  assert.equal(
    TINY_EXPORT.get("ufo/bold.ufo/glyphs/contents.plist"),
    plistText(`<dict>\n${pair(".notdef", "_notdef.glif")}${pair("A", "A_.glif")}${pair("I", "I_.glif")}${pair("O", "O_.glif")}${pair("con", "_con.glif")}${pair("space", "space.glif")}</dict>\n`));
});
test("E-ufo 3: lib.plist has public.glyphOrder equal to the Font's glyph order (strings, in order)", () => {
  for (const m of ["regular", "bold"]) {
    const { value } = readPlist(TINY_EXPORT.get(`ufo/${m}.ufo/lib.plist`));
    assert.deepEqual((value as Record<string, PV>)["public.glyphOrder"], TINY_ORDER);
  }
  // another order gives another lib
  const w = tiny({ order: [".notdef", "con", "A", "space", "O", "I"] });
  const r = core.buildFont(w.bound);
  const e = exported(w.bound, r.built!);
  assert.deepEqual((readPlist(e.get("ufo/regular.ufo/lib.plist")).value as Record<string, PV>)["public.glyphOrder"], [".notdef", "con", "A", "space", "O", "I"]);
});
test("E-ufo 3: every plist has the Apple header, is well formed, and writes dict keys in sorted order", () => {
  for (const f of TINY_EXPORT.files.filter((x) => x.path.endsWith(".plist"))) {
    assert.ok(f.text.startsWith(PLIST_HEAD), `${f.path} header`);
    assert.ok(f.text.endsWith("</plist>\n"), `${f.path} footer`);
    const { topKeys } = readPlist(f.text);
    assert.deepEqual(topKeys, [...topKeys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), `${f.path} keys sorted`);
  }
});
test("E-ufo 3: plists are indented with the fixed indent, one level per nesting, with no trailing spaces", () => {
  const t = TINY_EXPORT.get("ufo/regular.ufo/fontinfo.plist");
  assert.ok(t.includes(`\n${INDENT_PLIST}<key>unitsPerEm</key>\n${INDENT_PLIST}<integer>1000</integer>\n`), "dict entries are one level in");
  assert.ok(TINY_EXPORT.files.every((f) => !/[ \t]+\n/.test(f.text)), "no trailing whitespace anywhere");
});
test("E-ufo 3: plist strings are escaped (&, <, >) and parse back to the original", () => {
  const w = tiny({ family: 'Tom & <Jerry> "Co"' });
  const e = exported(w.bound, core.buildFont(w.bound).built!);
  const t = e.get("ufo/regular.ufo/fontinfo.plist");
  assert.ok(!t.includes("<Jerry>"), "the < and > are escaped");
  assert.ok(t.includes("Tom &amp; &lt;Jerry&gt;"));
  assert.equal(((readPlist(t).value as Record<string, PV>).familyName), 'Tom & <Jerry> "Co"');
});

// ================================================================ item 4: fontinfo.plist
const infoOf = (e: { get(p: string): string }, master: string) => readPlist(e.get(`ufo/${master}.ufo/fontinfo.plist`)).value as Record<string, PV>;
test("E-info 4: identity and units: familyName from the Font, styleName = master name, unitsPerEm = upm, all as the right plist types", () => {
  const r = infoOf(TINY_EXPORT, "regular"), b = infoOf(TINY_EXPORT, "bold");
  assert.strictEqual(r.familyName, "Tiny Family");
  assert.strictEqual(b.familyName, "Tiny Family");
  assert.strictEqual(r.styleName, "regular");
  assert.strictEqual(b.styleName, "bold");
  assert.strictEqual(r.unitsPerEm, 1000);
});
test("E-info 4: metrics come from the master's tokens, rounded half up to whole units (integers)", () => {
  // regular: x_height 505.5 -> 506, cap_height 700, ascender 740, descender -210.5 -> -210 (half up), line_gap 10.5 -> 11.
  const r = infoOf(TINY_EXPORT, "regular");
  assert.strictEqual(r.xHeight, 506);
  assert.strictEqual(r.capHeight, 700);
  assert.strictEqual(r.ascender, 740);
  assert.strictEqual(r.descender, -210);
  assert.strictEqual(r.openTypeHheaLineGap, 11);
});
test("E-info 4: a master's own tokens are used (bold has ascender 750; the others are inherited)", () => {
  const b = infoOf(TINY_EXPORT, "bold");
  assert.strictEqual(b.ascender, 750);
  assert.strictEqual(b.descender, -210);
  assert.strictEqual(b.xHeight, 506);
});
test("E-info 4: no real numbers and no negative zero anywhere in fontinfo", () => {
  for (const m of ["regular", "bold"]) {
    const t = TINY_EXPORT.get(`ufo/${m}.ufo/fontinfo.plist`);
    assert.ok(!t.includes("<real>"), "whole units are written as <integer>");
    assert.ok(!/-0</.test(t), "no -0");
  }
});
test("E-info 4: openTypeOS2VendorID is the Font's vendorId when present, absent when not", () => {
  assert.strictEqual(infoOf(TINY_EXPORT, "regular").openTypeOS2VendorID, "TMSN");
  const w = tiny({ vendor: null });
  const e = exported(w.bound, core.buildFont(w.bound).built!);
  assert.ok(!("openTypeOS2VendorID" in infoOf(e, "regular")));
});
test("E-info 4: version string to versionMajor and versionMinor (\"0.001\" is 0 and 1; \"1.234\" is 1 and 234)", () => {
  assert.strictEqual(infoOf(TINY_EXPORT, "regular").versionMajor, 1);
  assert.strictEqual(infoOf(TINY_EXPORT, "regular").versionMinor, 234);
  for (const [v, major, minor] of [["0.001", 0, 1], ["2.010", 2, 10], ["12.999", 12, 999], ["0.000", 0, 0]] as const) {
    const w = tiny({ version: v });
    const e = exported(w.bound, core.buildFont(w.bound).built!);
    const i = infoOf(e, "bold");
    assert.strictEqual(i.versionMajor, major, v);
    assert.strictEqual(i.versionMinor, minor, v);
  }
});
test("E-info 4: the whole fontinfo for regular (every key the contract names, sorted, exact text)", () => {
  const t = INDENT_PLIST;
  const i = (k: string, v: number) => `${t}<key>${k}</key>\n${t}<integer>${v}</integer>\n`;
  const s = (k: string, v: string) => `${t}<key>${k}</key>\n${t}<string>${v}</string>\n`;
  const expected = plistText(
    `<dict>\n${i("ascender", 740)}${i("capHeight", 700)}${i("descender", -210)}${s("familyName", "Tiny Family")}${i("openTypeHheaLineGap", 11)}` +
    `${s("openTypeOS2VendorID", "TMSN")}${s("styleName", "regular")}${i("unitsPerEm", 1000)}${i("versionMajor", 1)}${i("versionMinor", 234)}${i("xHeight", 506)}</dict>\n`);
  assert.equal(TINY_EXPORT.get("ufo/regular.ufo/fontinfo.plist"), expected);
});

// ================================================================ item 5: glif
const glifOf = (e: { get(p: string): string }, master: string, glyph: string) => e.get(`ufo/${master}.ufo/glyphs/${ufoFileName(glyph)}`);
test("E-glif 5: exact text for a line-only glyph with two unicodes (I in regular)", () => {
  const p = (x: number, y: number) => `${INDENT_GLIF.repeat(3)}<point x="${x}" y="${y}" type="line"/>\n`;
  assert.equal(
    glifOf(TINY_EXPORT, "regular", "I"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<glyph name="I" format="2">\n${INDENT_GLIF}<advance width="200"/>\n${INDENT_GLIF}<unicode hex="0049"/>\n${INDENT_GLIF}<unicode hex="1D400"/>\n` +
    `${INDENT_GLIF}<outline>\n${INDENT_GLIF.repeat(2)}<contour>\n${p(150, 700)}${p(50, 700)}${p(50, 0)}${p(150, 0)}${INDENT_GLIF.repeat(2)}</contour>\n${INDENT_GLIF}</outline>\n</glyph>\n`);
});
test("E-glif 5: exact text for two contours and anchors (A): contour order kept, overlapping contours both written, anchors before the outline", () => {
  const p = (x: number, y: number) => `${INDENT_GLIF.repeat(3)}<point x="${x}" y="${y}" type="line"/>\n`;
  const c = (...pts: [number, number][]) => `${INDENT_GLIF.repeat(2)}<contour>\n${pts.map(([x, y]) => p(x, y)).join("")}${INDENT_GLIF.repeat(2)}</contour>\n`;
  assert.equal(
    glifOf(TINY_EXPORT, "regular", "A"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<glyph name="A" format="2">\n${INDENT_GLIF}<advance width="200"/>\n${INDENT_GLIF}<unicode hex="0041"/>\n` +
    `${INDENT_GLIF}<anchor x="100" y="0" name="bottom"/>\n${INDENT_GLIF}<anchor x="100" y="150" name="top"/>\n` +
    `${INDENT_GLIF}<outline>\n${c([100, 0], [100, 100], [0, 100], [0, 0])}${c([150, 50], [150, 150], [50, 150], [50, 50])}${INDENT_GLIF}</outline>\n</glyph>\n`);
});
test("E-glif 5: format 2, name and advance width on every glif; unicode hex is uppercase and at least four digits, one element per code point", () => {
  for (const m of ["regular", "bold"]) for (const n of TINY_ORDER) {
    const g = readGlif(glifOf(TINY_EXPORT, m, n));
    assert.equal(g.format, "2");
    assert.equal(g.name, n);
    const adv = tinyBuilt().masters.find((x) => x.name === m)!.glyphs.find((x) => x.glyph === n)!.advance;
    assert.strictEqual(g.advance, adv, `${n} in ${m}`);
  }
  assert.deepEqual(readGlif(glifOf(TINY_EXPORT, "regular", "space")).unicodes, ["0020", "00A0"]);
  assert.deepEqual(readGlif(glifOf(TINY_EXPORT, "regular", "I")).unicodes, ["0049", "1D400"]);
  assert.deepEqual(readGlif(glifOf(TINY_EXPORT, "regular", "O")).unicodes, ["004F"]);
});
test("E-glif 5: a glyph with no unicodes has no <unicode> element (.notdef, con); that is not an error", () => {
  for (const n of [".notdef", "con"]) assert.deepEqual(readGlif(glifOf(TINY_EXPORT, "regular", n)).unicodes, [], n);
  assert.deepEqual(errorsOf(TINY_EXPORT.diagnostics), []);
});
test("E-glif 5: a glyph with an empty outline has no contours (an empty <outline/> or none is fine) and keeps its advance", () => {
  const g = readGlif(glifOf(TINY_EXPORT, "regular", "space"));
  assert.deepEqual(g.contours, []);
  assert.strictEqual(g.advance, 250);
});
test("E-glif 5: segment types map exactly. line gives one `line` point; curve gives offcurve, offcurve, curve; the closing point is the contour start", () => {
  for (const m of tinyBuilt().masters) for (const sp of m.glyphs) {
    const g = readGlif(glifOf(TINY_EXPORT, m.name, sp.glyph));
    assert.deepEqual(g.contours, sp.contours.map(expectedPoints), `${sp.glyph} in ${m.name}`);
    for (const [ci, c] of sp.contours.entries()) {
      const last = g.contours[ci]!.at(-1)!;
      assert.deepEqual([last.x, last.y], [...c.start], `the closing point of ${c.id} is its start`);
      assert.notEqual(last.type, "offcurve", "a contour does not end on an off-curve point");
    }
  }
});
test("E-glif 5: O has 8 points in its first contour (3 + 1 + 3 + 1) and 3 in its second, in the model's order", () => {
  const g = readGlif(glifOf(TINY_EXPORT, "regular", "O"));
  assert.deepEqual(g.contours.map((c) => c.length), [8, 3]);
  assert.deepEqual(g.contours[0]!.map((p) => p.type), ["offcurve", "offcurve", "curve", "line", "offcurve", "offcurve", "curve", "line"]);
  assert.deepEqual(g.contours[0]!.map((p) => [p.x, p.y]), [[160, 0], [200, 40], [200, 100], [200, 300], [200, 360], [160, 400], [100, 400], [100, 0]]);
});
test("E-glif 5: no point is smooth (no smooth attribute anywhere), and curve points carry no extra names", () => {
  for (const f of TINY_EXPORT.files.filter((x) => x.path.endsWith(".glif"))) {
    assert.ok(!/smooth=/.test(f.text), `${f.path} has no smooth attribute`);
  }
});
test("E-glif 5: anchors come from Spaced.anchors, sorted by name, one element each with x, y and name", () => {
  assert.deepEqual(readGlif(glifOf(TINY_EXPORT, "regular", "A")).anchors, [{ x: 100, y: 0, name: "bottom" }, { x: 100, y: 150, name: "top" }]);
  assert.deepEqual(readGlif(glifOf(TINY_EXPORT, "regular", "O")).anchors, [{ x: 150, y: 400, name: "top" }]);
  assert.deepEqual(readGlif(glifOf(TINY_EXPORT, "regular", "I")).anchors, []);
});
test("E-glif 5: glif children are in the format's order: advance, unicode, anchor, outline", () => {
  const order = ["advance", "unicode", "anchor", "outline"];
  for (const f of TINY_EXPORT.files.filter((x) => x.path.endsWith(".glif"))) {
    const kids = readGlif(f.text).childOrder;
    const idx = kids.map((k) => order.indexOf(k));
    assert.ok(idx.every((i) => i >= 0), `${f.path} has only known children: ${kids}`);
    assert.deepEqual(idx, [...idx].sort((a, b) => a - b), `${f.path} children in order: ${kids}`);
  }
});
test("E-glif 5: fractional or already rounded coordinates are written as given (integers print without a decimal point)", () => {
  for (const f of TINY_EXPORT.files.filter((x) => x.path.endsWith(".glif"))) {
    assert.ok(!/(x|y|width)="-?[0-9]+\.[0-9]/.test(f.text), `${f.path} has whole numbers`);
    assert.ok(!/="-0"/.test(f.text), `${f.path} has no negative zero`);
  }
});
test("E-glif 5: glif text is the same for the same Spaced in both layouts of masters: the bold file holds the bold geometry", () => {
  const g = readGlif(glifOf(TINY_EXPORT, "bold", "I"));
  assert.strictEqual(g.advance, 260);
  assert.deepEqual(g.contours[0]!.map((p) => p.x), [210, 50, 50, 210]);
});

// ---------------------------------------------------------------- file naming (UFO 3 userNameToFileName)
test("E-name 5: spec rules, by hand. A -> A_.glif, .notdef -> _notdef.glif, AE -> A_E_.glif, a.sc -> a.sc.glif, con -> _con.glif", () => {
  // These are the oracle's own answers, hand-checked against the rules: uppercase gets a trailing underscore, a leading dot becomes _, a reserved device name gets a leading _.
  for (const [n, f] of [["A", "A_.glif"], [".notdef", "_notdef.glif"], ["AE", "A_E_.glif"], ["a.sc", "a.sc.glif"], ["con", "_con.glif"], ["space", "space.glif"], ["one", "one.glif"], ["a-b_c", "a-b_c.glif"]] as const)
    assert.equal(ufoFileName(n), f);
});
test("E-name 5: the files written are named by the rules (checked against the independent oracle, for glyphs with caps, dot and reserved names)", () => {
  const names = [".notdef", "space", "A", "I", "O", "con", "a.sc", "AE", "Aring.alt"];
  const extra: Record<string, string> = {};
  for (const n of ["a.sc", "AE", "Aring.alt"]) extra[n] = "  use: []\n  advance: 3 * u\n";
  const w = tiny({ glyphs: extra, order: names });
  const e = exported(w.bound, core.buildFont(w.bound).built!);
  const got = e.files.filter((f) => f.path.startsWith("ufo/regular.ufo/glyphs/") && f.path.endsWith(".glif")).map((f) => f.path.slice("ufo/regular.ufo/glyphs/".length)).sort();
  assert.deepEqual(got, names.map(ufoFileName).sort());
  const map = (readPlist(e.get("ufo/regular.ufo/glyphs/contents.plist")).value as Record<string, string>);
  for (const n of names) assert.equal(map[n], ufoFileName(n), n);
  assert.equal(readGlif(e.get(`ufo/regular.ufo/glyphs/${map["AE"]}`)).name, "AE", "the glif's name attribute is the glyph name, not the file name");
});

// ================================================================ item 6: designspace
interface DS { root: XNode; axes: XNode[]; sources: XNode[]; instances: XNode[] }
const designspace = (e: { get(p: string): string }, name = "tiny"): DS => {
  const root = parseXml(e.get(`${name}.designspace`));
  assert.equal(root.tag, "designspace");
  const sec = (t: string) => kidsOf(root, t)[0]?.kids ?? [];
  return { root, axes: sec("axes"), sources: sec("sources"), instances: sec("instances") };
};
const loc = (n: XNode): Record<string, number> => {
  const l = kidsOf(n, "location")[0];
  assert.ok(l, `<location> in <${n.tag}>`);
  return Object.fromEntries(kidsOf(l!, "dimension").map((d) => [d.attrs.name!, Number(d.attrs.xvalue)]));
};
test("E-ds 6: designspace format 4.1; sections in the order axes, sources, instances", () => {
  const d = designspace(TINY_EXPORT);
  assert.equal(d.root.attrs.format, "4.1");
  assert.deepEqual(d.root.kids.map((k) => k.tag), ["axes", "sources", "instances"]);
  assert.ok(TINY_EXPORT.get("tiny.designspace").startsWith("<?xml"));
});
test("E-ds 6: one <axis> per Font axis with tag, name, minimum, default, maximum", () => {
  const d = designspace(TINY_EXPORT);
  assert.equal(d.axes.length, 1);
  assert.ok(d.axes.every((a) => a.tag === "axis"));
  const a = d.axes[0]!.attrs;
  assert.equal(a.tag, "wght");
  assert.equal(a.name, "Weight");
  assert.equal(Number(a.minimum), 400);
  assert.equal(Number(a.default), 400);
  assert.equal(Number(a.maximum), 700);
});
test("E-ds 6: one <source> per master, in master order, with filename ufo/<master>.ufo, familyname, stylename and a location by axis name", () => {
  const d = designspace(TINY_EXPORT);
  assert.deepEqual(d.sources.map((s) => s.attrs.filename), ["ufo/regular.ufo", "ufo/bold.ufo"]);
  assert.deepEqual(d.sources.map((s) => s.attrs.familyname), ["Tiny Family", "Tiny Family"]);
  assert.deepEqual(d.sources.map((s) => s.attrs.stylename), ["regular", "bold"]);
  assert.deepEqual(d.sources.map(loc), [{ Weight: 400 }, { Weight: 700 }]);
  const files = new Set(TINY_EXPORT.files.map((f) => f.path));
  for (const s of d.sources) assert.ok(files.has(`${s.attrs.filename}/metainfo.plist`), `${s.attrs.filename} is a UFO in the output`);
});
test("E-ds 6: one <instance> per Font instance with its location", () => {
  const d = designspace(TINY_EXPORT);
  assert.equal(d.instances.length, 2);
  assert.deepEqual(d.instances.map((i) => i.attrs.stylename ?? i.attrs.name), ["Regular", "Bold"]);
  assert.deepEqual(d.instances.map(loc), [{ Weight: 400 }, { Weight: 700 }]);
});
test("E-ds 6: the default master's location equals the axis defaults (the default master `regular` is a source at the default)", () => {
  const d = designspace(TINY_EXPORT);
  const defaults = Object.fromEntries(d.axes.map((a) => [a.attrs.name!, Number(a.attrs.default)]));
  const atDefault = d.sources.filter((s) => JSON.stringify(loc(s)) === JSON.stringify(defaults));
  assert.deepEqual(atDefault.map((s) => s.attrs.stylename), ["regular"]);
});
test("E-ds 6: names with & < > \" are escaped in attributes and read back unchanged", () => {
  const w = tiny({ family: 'Tom & <Jerry> "Co"' });
  const e = exported(w.bound, core.buildFont(w.bound).built!);
  assert.equal(designspace(e).sources[0]!.attrs.familyname, 'Tom & <Jerry> "Co"');
  assert.ok(!e.get("tiny.designspace").includes("<Jerry>"));
});

// ================================================================ item 7: overlaps not merged
test("E-overlap 7: two overlapping contours are written as two contours (no boolean union here)", () => {
  const g = readGlif(glifOf(TINY_EXPORT, "regular", "A"));
  assert.equal(g.contours.length, 2);
  assert.deepEqual(g.contours.map((c) => c.length), [4, 4]);
});

// ================================================================ item 8: errors
const bothErrors = (w: ReturnType<typeof tiny>) => {
  const b = core.buildFont(w.bound);
  const e = b.built ? core.exportFont(w.bound, b.built) : { files: [] as OutFile[], diagnostics: [] as Diag[] };
  return { b, e, errors: errorsOf([...b.diagnostics, ...e.diagnostics]) };
};
test("E-err 8: two glyph names that collide on the UFO file name (A -> A_.glif, a_ -> a_.glif, same name ignoring case) are an error naming both, the file, and the document", () => {
  const w = tiny({ glyphs: { a_: "  use: []\n  advance: 3 * u\n" }, order: [...TINY_ORDER, "a_"] });
  const { errors } = bothErrors(w);
  assert.ok(errors.length >= 1, "a collision is an error");
  const d = errors.find((x) => /A/.test(x.message) && /a_/.test(x.message));
  assert.ok(d, `an error names both glyphs:\n${errors.map((x) => core.format(x)).join("\n")}`);
  assert.match(d!.message, /\.glif/, "the file name is named");
  const inFont = d!.doc === "Font/tiny" && d!.span.file === "fonts/tiny.yaml" && d!.path.startsWith("spec.glyphs[");
  const inGlyph = /^Glyph\/(A|a_)$/.test(d!.doc) && d!.span.file === docFile(d!.doc.slice(6));
  assert.ok(inFont || inGlyph, `located at the Font's glyph list or at a glyph document; got ${d!.doc} ${d!.span.file} ${d!.path}`);
  assert.ok(["A", "a_"].includes(d!.text), `text is the offending glyph name, got ${JSON.stringify(d!.text)}`);
});
test("E-err 8: names that differ only in case but give different files do not collide (A -> A_.glif and a -> a.glif)", () => {
  const w = tiny({ glyphs: { a: "  use: []\n  advance: 3 * u\n" }, order: [...TINY_ORDER, "a"] });
  const { errors } = bothErrors(w);
  assert.deepEqual(errors, []);
});
test("E-err 8: an unparseable version is an error at the Font's spec.version naming the value (forged past the schema)", () => {
  for (const bad of ["abc", "1.2", "1.2345", "-1.001"]) {
    const w = tiny({ mutate: (p) => { fontDoc(p, "tiny").spec.version = bad; } });
    const { errors } = bothErrors(w);
    const d = errors.find((x) => x.path === "spec.version");
    assert.ok(d, `version ${bad} is rejected:\n${errors.map((x) => core.format(x)).join("\n")}`);
    assert.equal(d!.doc, "Font/tiny");
    assert.equal(d!.span.file, "fonts/tiny.yaml");
    assert.ok(d!.message.includes(bad), `the message names the value ${bad}: ${d!.message}`);
    assert.match(d!.message, /version/i);
  }
});
test("E-err 8: all problems are reported together (a bad version and a file-name collision in one run)", () => {
  const w = tiny({ glyphs: { a_: "  use: []\n  advance: 3 * u\n" }, order: [...TINY_ORDER, "a_"], mutate: (p) => { fontDoc(p, "tiny").spec.version = "abc"; } });
  const { errors } = bothErrors(w);
  assert.ok(errors.some((x) => x.path === "spec.version"), "the version error");
  assert.ok(errors.some((x) => /a_/.test(x.message) && /A/.test(x.message)), "the collision error");
});
test("E-err 8: a good export has no errors and no warnings from the exporter", () => {
  assert.deepEqual(TINY_EXPORT.diagnostics, []);
});
test("E-err 8: required tokens and duplicate unicodes are already rejected by bind (so export never sees them); the messages name the value", () => {
  // Precondition documented as a test: these two cases of contract item 8 are caught earlier. They pass today.
  const files = [...tiny().files];
  const noAsc = files.map((f) => (f.path === "flavors/tk.yaml" ? { ...f, text: f.text.replace("    ascender: 0.74 * upm\n", "") } : f.path === "flavors/base.yaml" ? { ...f, text: f.text.replace(/ {4}ascender:.*\n/, "") } : f));
  const l = core.load(noAsc, SCHEMA);
  const b = core.bind(l.project, "tiny");
  assert.ok(errorsOf(b.diagnostics).some((d) => /ascender/.test(d.message)), "missing ascender");
  const dup = files.map((f) => (f.path === "glyphs/con.yaml" ? { ...f, text: f.text.replace("  use: []", "  unicodes: [U+0041]\n  use: []") } : f));
  const b2 = core.bind(core.load(dup, SCHEMA).project, "tiny");
  assert.ok(errorsOf(b2.diagnostics).some((d) => /U\+0041/.test(d.message)), "duplicate unicode");
});

// ================================================================ the sample foundry
test("the whole sample foundry (font straight) builds and exports; every glif is well-formed XML with the same structure in every master", () => {
  const l = core.load(FULL_SAMPLE, SCHEMA);
  assert.ok(l.project, show(l.diagnostics));
  const b = core.bind(l.project, "straight");
  assert.deepEqual(errorsOf(b.diagnostics), [], show(b.diagnostics));
  const built = core.buildFont(b.bound);
  assert.deepEqual(errorsOf(built.diagnostics), [], show(built.diagnostics));
  assert.ok(built.built);
  const e = core.exportFont(b.bound, built.built!);
  assert.deepEqual(errorsOf(e.diagnostics), [], show(e.diagnostics));

  const doc = (l.project as any).index.get("Font/straight");
  const glyphs: string[] = doc.spec.glyphs;
  const masters: string[] = doc.spec.masters.map((m: any) => m.name);
  assert.deepEqual(masters, ["regular", "bold", "condensed", "bold-condensed"]);
  const by = new Map(e.files.map((f) => [f.path, f.text]));
  assert.equal(by.size, e.files.length);
  assert.deepEqual(e.files.map((f) => f.path), [...e.files.map((f) => f.path)].sort((a, b2) => (a < b2 ? -1 : a > b2 ? 1 : 0)));

  const sigs = new Map<string, Set<string>>();
  for (const m of masters) {
    const base = `ufo/${m}.ufo/`;
    for (const f of UFO_FILES) assert.ok(by.has(base + f), base + f);
    const order = (readPlist(by.get(base + "lib.plist")!).value as Record<string, PV>)["public.glyphOrder"];
    assert.deepEqual(order, glyphs);
    const contents = readPlist(by.get(base + "glyphs/contents.plist")!).value as Record<string, string>;
    assert.deepEqual(Object.keys(contents).sort(), [...glyphs].sort());
    for (const g of glyphs) {
      assert.equal(contents[g], ufoFileName(g), `file name of ${g}`);
      const text = by.get(`${base}glyphs/${contents[g]}`);
      assert.ok(text !== undefined, `${base}glyphs/${contents[g]} exists`);
      const gl = readGlif(text!); // parseXml throws unless well formed
      assert.equal(gl.name, g);
      assert.equal(gl.format, "2");
      assert.ok(gl.advance !== undefined && Number.isInteger(gl.advance) && gl.advance >= 0, `${g} advance`);
      const sig = JSON.stringify(gl.contours.map((c) => c.map((p) => p.type)));
      (sigs.get(g) ?? sigs.set(g, new Set()).get(g)!).add(sig);
    }
    const files = e.files.filter((f) => f.path.startsWith(base)).length;
    assert.equal(files, UFO_FILES.length + glyphs.length, `${m} file count`);
  }
  for (const [g, s] of sigs) assert.equal(s.size, 1, `${g} has the same contours and point types in every master`);
  assert.ok([...sigs.values()].some((s) => JSON.parse([...s][0]!).length > 0), "some glyphs have outlines");

  const d = designspace({ get: (p) => by.get(p)! }, "straight");
  assert.equal(d.root.attrs.format, "4.1");
  assert.deepEqual(d.axes.map((a) => a.attrs.tag), ["wght", "wdth"]);
  assert.deepEqual(d.sources.map((s) => s.attrs.filename), masters.map((m) => `ufo/${m}.ufo`));
  assert.equal(d.instances.length, 2);
});
