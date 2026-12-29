// Inspect (SPEC section 8.1): the numbers an editor needs, read from the same stages the build runs.
// inspectGlyph gives, for one glyph in one master, every instance's knots, handles, ports, resolved parameters, attach
// transforms, trims, outline, box and point counts, plus the glyph's box, advance, sidebearings and anchors.
// listCodepoints lists the codepoints a Font's glyphs claim, with a character class and a build status.
// Nothing here changes what the build produces: it calls place and expand (in their detailed forms) and space.
// Coordinates (instances, bbox, anchors) are glyph coordinates as placed, before spacing and rounding, so they overlay each other;
// advance, lsb and rsb come from the spaced (rounded) outline.
// Pure: no Node or DOM APIs.
import type { Contour, Diagnostic, Outline, Point, Stroke } from "./contracts.ts";
import { type Bound, assertBound } from "./bound.ts";
import { type TrimRecord, curve, dirIn, dirOut, expandDetailed, sideTension } from "./expand.ts";
import { type AttachInfo, type ParamRow, placeDetailed } from "./place.ts";
import { criticalTs, spaceDetailed } from "./space.ts";

const DEG = Math.PI / 180;

export interface Box { minX: number; minY: number; maxX: number; maxY: number }
/** A corner side as placed: only the fields the source gave. */
export interface InspectedSide { turn?: number; scale?: number }
export interface InspectedKnot { name?: string; at: Point; dir: number; width: number; tension?: number; in?: InspectedSide; out?: InspectedSide; handleIn?: Point; handleOut?: Point }
export interface InspectedPort { name: string; at: Point; dir?: number; width?: number }
export type InspectedParam = ParamRow;
export interface InspectedInstance {
  id: string; part: string; kind: "stroke" | "shape"; closed: boolean;
  /** A stroke's own tension: the default for knots without their own. Absent for shapes. */
  tension?: number;
  params: Record<string, number>;
  /** Every param the Part declares (knots excluded), in declaration order: the text, whether the glyph sets it, and its value in this master. */
  paramRows: InspectedParam[];
  knots: InspectedKnot[];
  ports: InspectedPort[];
  outline: Contour[];
  bbox: Box;
  /** Points in the UFO sense: a line segment is 1, a curve segment 3 (the closing point is the contour start, not counted twice). */
  pointCount: number;
  /** One list per contour of the instance, one "line" or "curve" per segment. */
  segmentTypes: ("line" | "curve")[][];
}
export type InspectedTrim = TrimRecord;
export interface InspectedAttach extends AttachInfo { instance: string }
export interface Inspected {
  instances: InspectedInstance[];
  trims: InspectedTrim[];
  attaches: InspectedAttach[];
  diagnostics: Diagnostic[];
  bbox: Box;
  advance: number;
  lsb: number;
  rsb: number;
  anchors: Record<string, Point>;
  /** The glyph scope (tokens and params) as numbers for this master. Empty when the glyph could not be placed. */
  scope: Record<string, number>;
}

const EMPTY: Box = { minX: 0, minY: 0, maxX: 0, maxY: 0 };

/** The true box of some contours: end points and the interior extremes of every cubic, never control points. */
function boxOf(contours: Contour[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const take = (p: Point) => {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  };
  const at = (a: number, b: number, c: number, d: number, t: number) => { const m = 1 - t; return m * m * m * a + 3 * m * m * t * b + 3 * m * t * t * c + t * t * t * d; };
  for (const c of contours) {
    let p: Point = c.start;
    take(p);
    for (const s of c.segments) {
      take(s.to);
      if (s.type === "curve") {
        const ts = [...criticalTs(p[0], s.c1[0], s.c2[0], s.to[0]), ...criticalTs(p[1], s.c1[1], s.c2[1], s.to[1])];
        for (const t of ts) take([at(p[0], s.c1[0], s.c2[0], s.to[0], t), at(p[1], s.c1[1], s.c2[1], s.to[1], t)]);
      }
      p = s.to;
    }
  }
  return minX === Infinity ? { ...EMPTY } : { minX, minY, maxX, maxY };
}
const union = (boxes: Box[]): Box => boxes.length === 0 ? { ...EMPTY } : {
  minX: Math.min(...boxes.map((b) => b.minX)), minY: Math.min(...boxes.map((b) => b.minY)),
  maxX: Math.max(...boxes.map((b) => b.maxX)), maxY: Math.max(...boxes.map((b) => b.maxY)),
};

/** Knots of a stroke with the handle points of the centre line: the curve rule of SPEC section 6 applied to the knots themselves. */
function knotsWithHandles(s: Stroke): InspectedKnot[] {
  const ks = s.knots;
  const out: InspectedKnot[] = ks.map((k) => ({ ...(k.name !== undefined ? { name: k.name } : {}), at: k.at, dir: k.dir, width: k.width, ...(k.tension !== undefined ? { tension: k.tension } : {}), ...(k.in ? { in: { ...k.in } } : {}), ...(k.out ? { out: { ...k.out } } : {}) }));
  if (s.geometry !== "curve") return out;
  const unit = (d: number): Point => [Math.cos(d * DEG), Math.sin(d * DEG)];
  const last = s.closed ? ks.length : ks.length - 1;
  for (let i = 0; i < last; i++) {
    const j = (i + 1) % ks.length;
    const seg = curve(ks[i]!.at, ks[j]!.at, unit(dirOut(ks[i]!)), unit(dirIn(ks[j]!)), s.tension, sideTension(s, ks[i]!, "out"), sideTension(s, ks[j]!, "in"));
    if (seg.type !== "curve") continue;
    out[i]!.handleOut = seg.c1;
    out[j]!.handleIn = seg.c2;
  }
  return out;
}

/**
 * Everything an editor shows about one glyph in one master. Works when the glyph has errors: it returns what could be
 * placed and expanded, with the diagnostics. Then advance, lsb, rsb and anchors are 0 and empty (space did not run).
 */
export function inspectGlyph(bound: Bound, glyph: string, master: string): Inspected {
  const b = assertBound(bound);
  const pl = placeDetailed(b, glyph, master);
  const diagnostics: Diagnostic[] = [...pl.diagnostics];
  const none: Inspected = { instances: [], trims: [], attaches: [], diagnostics, bbox: { ...EMPTY }, advance: 0, lsb: 0, rsb: 0, anchors: {}, scope: {} };
  if (!pl.skeleton) return none;
  const ex = expandDetailed(pl.skeleton);
  diagnostics.push(...ex.diagnostics);

  const instances: InspectedInstance[] = [];
  const attaches: InspectedAttach[] = [];
  for (const info of pl.info) {
    const item = pl.skeleton.items.find((i) => i.id === info.id);
    if (!item) continue;
    const outline = ex.contours.filter((c) => c.id === info.id || c.id === `${info.id}.counter`);
    const segmentTypes = outline.map((c) => c.segments.map((s) => s.type));
    instances.push({
      id: info.id, part: info.part, kind: item.kind, closed: item.kind === "shape" ? true : item.closed,
      ...(item.kind === "stroke" ? { tension: item.tension } : {}),
      params: info.params,
      paramRows: info.paramRows,
      knots: item.kind === "stroke" ? knotsWithHandles(item) : [],
      ports: info.ports,
      outline,
      bbox: boxOf(outline),
      pointCount: segmentTypes.reduce((n, ts) => n + ts.reduce((m, t) => m + (t === "curve" ? 3 : 1), 0), 0),
      segmentTypes,
    });
    for (const a of info.attaches) attaches.push({ instance: info.id, ...a });
  }
  const bbox = union(instances.filter((i) => i.outline.length > 0).map((i) => i.bbox));
  const result: Inspected = { instances, trims: ex.trims, attaches, diagnostics, bbox, advance: 0, lsb: 0, rsb: 0, anchors: {}, scope: pl.scope ?? {} };

  if (diagnostics.some((d) => d.severity === "error")) return result;
  const outline: Outline = { glyph: pl.skeleton.glyph, master: pl.skeleton.master, contours: ex.contours };
  const sp = spaceDetailed(b, outline, pl.skeleton);
  const seen = new Set(diagnostics.map((d) => JSON.stringify(d)));
  for (const d of sp.diagnostics) if (!seen.has(JSON.stringify(d))) diagnostics.push(d);
  if (sp.spaced) {
    const spaced = boxOf(sp.spaced.contours);
    result.advance = sp.spaced.advance;
    result.lsb = spaced.minX;
    result.rsb = sp.spaced.advance - spaced.maxX;
    result.anchors = sp.rawAnchors;
  }
  return result;
}

export interface FontMasterEntry { master: string; status: "built" | "error"; diagnostics: Diagnostic[] }
export interface FontGlyphEntry { glyph: string; unicodes: string[]; masters: FontMasterEntry[]; status: "built" | "error" }
export interface FontSummary {
  glyphs: number;
  /** Glyphs with no error in any master. */
  built: number;
  /** Glyphs with an error in some master. */
  error: number;
  /** Error and warning diagnostics counted over every glyph and master entry (an error in four masters counts four). Font-level diagnostics are not included. */
  errors: number;
  warnings: number;
}
export interface FontInspected {
  glyphs: FontGlyphEntry[];
  summary: FontSummary;
  /** Font-level diagnostics, not tied to a glyph. Today only an unknown Font name; each glyph's own diagnostics are in its master entries. */
  diagnostics: Diagnostic[];
}

/**
 * Every glyph the Font lists, in the Font's order, in every master (the Font's order): the diagnostics place, expand and space
 * report for it (via inspectGlyph), a status per master ("error" when any diagnostic is an error) and per glyph (error in any
 * master). Never throws on a glyph with errors; one bad glyph does not stop the others. Read-only.
 */
export function inspectFont(bound: Bound, fontName: string): FontInspected {
  const b = assertBound(bound);
  const font = b.docs[`Font/${fontName}`];
  const diagnostics: Diagnostic[] = [];
  if (!font) {
    diagnostics.push({ severity: "error", message: `Font "${fontName}" is not in the workspace`, doc: `Font/${fontName}`, path: "", text: "", span: undefined } as unknown as Diagnostic);
    return { glyphs: [], summary: { glyphs: 0, built: 0, error: 0, errors: 0, warnings: 0 }, diagnostics };
  }
  const names: string[] = font.spec.glyphs ?? [];
  const masters: string[] = (font.spec.masters ?? []).map((m: { name: string }) => m.name);
  const glyphs: FontGlyphEntry[] = [];
  const summary: FontSummary = { glyphs: 0, built: 0, error: 0, errors: 0, warnings: 0 };
  for (const g of names) {
    const unicodes: string[] = b.docs[`Glyph/${g}`]?.spec.unicodes ?? [];
    const entries: FontMasterEntry[] = masters.map((m) => {
      const ds = inspectGlyph(b, g, m).diagnostics;
      for (const d of ds) d.severity === "error" ? summary.errors++ : summary.warnings++;
      return { master: m, status: ds.some((d) => d.severity === "error") ? "error" : "built", diagnostics: ds };
    });
    const status = entries.some((e) => e.status === "error") ? "error" : "built";
    summary.glyphs++;
    if (status === "error") summary.error++; else summary.built++;
    glyphs.push({ glyph: g, unicodes: [...unicodes], masters: entries, status });
  }
  return { glyphs, summary, diagnostics };
}

export type CodepointClass = "letter-upper" | "letter-lower" | "digit" | "punctuation" | "symbol" | "mark" | "other";
export interface CodepointEntry {
  codepoint: number;
  char: string;
  class: CodepointClass;
  /** The glyph that claims the codepoint; "" for a missing one. */
  glyph: string;
  status: "built" | "error" | "missing";
}

/** Character class from the Unicode general category, by property escapes (no tables here). */
function classOf(ch: string): CodepointClass {
  if (/^\p{Lu}$/u.test(ch)) return "letter-upper";
  if (/^\p{Ll}$/u.test(ch)) return "letter-lower";
  if (/^\p{Nd}$/u.test(ch)) return "digit";
  if (/^\p{P}$/u.test(ch)) return "punctuation";
  if (/^\p{S}$/u.test(ch)) return "symbol";
  if (/^\p{M}$/u.test(ch)) return "mark";
  return "other";
}

/**
 * Every codepoint the Font's glyphs list, in ascending order, with its character, class, glyph and status
 * ("error" when the glyph has an error in any master), plus a "missing" entry for each printable ASCII
 * codepoint (U+0020 to U+007E) that no glyph claims.
 */
export function listCodepoints(bound: Bound, fontName: string): CodepointEntry[] {
  const b = assertBound(bound);
  const font = b.docs[`Font/${fontName}`];
  const glyphs: string[] = font?.spec.glyphs ?? [];
  const masters: string[] = (font?.spec.masters ?? []).map((m: { name: string }) => m.name);
  const entries = new Map<number, CodepointEntry>();
  for (const g of glyphs) {
    const unicodes: string[] = b.docs[`Glyph/${g}`]?.spec.unicodes ?? [];
    if (unicodes.length === 0) continue;
    const bad = masters.some((m) => inspectGlyph(b, g, m).diagnostics.some((d) => d.severity === "error"));
    for (const u of unicodes) {
      const cp = parseInt(u.replace(/^U\+/i, ""), 16);
      if (!Number.isFinite(cp) || entries.has(cp)) continue;
      const char = String.fromCodePoint(cp);
      entries.set(cp, { codepoint: cp, char, class: classOf(char), glyph: g, status: bad ? "error" : "built" });
    }
  }
  for (let cp = 0x20; cp <= 0x7e; cp++) {
    if (entries.has(cp)) continue;
    const char = String.fromCodePoint(cp);
    entries.set(cp, { codepoint: cp, char, class: classOf(char), glyph: "", status: "missing" });
  }
  return [...entries.values()].sort((p, q) => p.codepoint - q.codepoint);
}
