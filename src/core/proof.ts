// The proof sheet: one SVG per master, all glyphs in a row, with guide lines (baseline, x-height, cap height,
// ascender, descender), overshoot bands, and each glyph's origin tick and advance line. Strings in, string out; pure.
// Guide values come from the merged tokens of the master (the caller resolves them). Nothing here is hard-coded
// except the drawing style. Fill is nonzero: expand winds outers ccw and counters cw, so counters are holes and overlapping strokes merge (evenodd punched holes where strokes cross). Numbers are rounded to 3 decimals; element order is fixed so output is byte-identical.
import type { Outline } from "./contracts.ts";

export interface ProofGuides { xHeight: number; capHeight: number; ascender: number; descender: number; overshoot: number }
export interface ProofGlyph { name: string; advance: number; outline: Outline }
export interface ProofInput { master: string; upm: number; guides: ProofGuides; glyphs: ProofGlyph[];
  /** Space between one glyph's advance and the next origin. When given, glyphs sit at their advance (origin to origin = advance + gap). When absent, glyphs are laid out by bounding box, 0.1 em apart. */
  gap?: number }

/** Round to 3 decimals, never write -0. */
const n = (x: number): string => { const r = Math.round(x * 1000) / 1000; return r === 0 ? "0" : String(r); };
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Every point of an outline, control points included. */
const pointsOf = (o: Outline): (readonly [number, number])[] =>
  o.contours.flatMap((c) => [c.start, ...c.segments.flatMap((s) => (s.type === "line" ? [s.to] : [s.c1, s.c2, s.to]))]);

export function renderProof(input: ProofInput): string {
  const { master, upm, guides: g } = input;
  const drawn = input.glyphs.filter((x) => x.outline.contours.length > 0); // no contours: no path, no marks
  const byAdvance = input.gap !== undefined;
  const gap = input.gap ?? 0.1 * upm, pad = 0.03 * upm, labelW = 0.3 * upm, font = 0.024 * upm, stroke = 0.002 * upm;

  // Horizontal layout: origins left to right so that bounding boxes are `gap` apart.
  const placed: { glyph: ProofGlyph; ox: number; minX: number; maxX: number }[] = [];
  let right = 0, nextOrigin = 0, rowRight = pad + labelW;
  let minY = Math.min(g.descender, -g.overshoot), maxY = Math.max(g.ascender, g.capHeight, g.xHeight + g.overshoot);
  drawn.forEach((glyph, i) => {
    const pts = pointsOf(glyph.outline);
    const minX = Math.min(...pts.map((p) => p[0])), maxX = Math.max(...pts.map((p) => p[0]));
    minY = Math.min(minY, ...pts.map((p) => p[1])); maxY = Math.max(maxY, ...pts.map((p) => p[1]));
    const ox = i === 0 ? pad + labelW - Math.min(0, minX) : byAdvance ? nextOrigin : right + gap - minX;
    nextOrigin = ox + glyph.advance + gap;
    placed.push({ glyph, ox, minX, maxX });
    right = ox + maxX;
    rowRight = Math.max(rowRight, ox + maxX, ox + glyph.advance);
  });
  const width = rowRight + pad, captionH = drawn.length ? 3 * font : 0;
  const base = pad + maxY;                       // svg y of the baseline
  const sy = (v: number) => base - v;            // font units (up) to svg y (down)
  const height = pad + (maxY - minY) + pad + captionH;
  const x1 = pad, x2 = width - pad;

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(height)}" viewBox="0 0 ${n(width)} ${n(height)}" data-master="${esc(master)}">`);
  out.push(`<rect class="background" x="0" y="0" width="${n(width)}" height="${n(height)}" fill="#ffffff"/>`);
  // overshoot bands (behind everything)
  const os = g.overshoot;
  for (const [cls, at] of [["baseline", 0], ["x-height", g.xHeight]] as const)
    out.push(`<rect class="overshoot" data-guide="${cls}" x="${n(x1)}" y="${n(sy(at + os))}" width="${n(x2 - x1)}" height="${n(2 * os)}" fill="#4a90d9" fill-opacity="0.12"/>`);
  // guide lines and their labels, in a fixed order
  const lines: [string, number][] = [["ascender", g.ascender], ["cap-height", g.capHeight], ["x-height", g.xHeight], ["baseline", 0], ["descender", g.descender]];
  for (const [name, v] of lines)
    out.push(`<line class="guide" data-guide="${name}" x1="${n(x1)}" y1="${n(sy(v))}" x2="${n(x2)}" y2="${n(sy(v))}" stroke="${name === "baseline" ? "#888888" : "#bbbbbb"}" stroke-width="${n(stroke)}"/>`);
  for (const [name, v] of lines)
    out.push(`<text class="label" data-guide="${name}" x="${n(x1)}" y="${n(sy(v) - font * 0.3)}" font-size="${n(font)}" font-family="sans-serif" fill="#777777">${name} ${n(v)}</text>`);
  // origin ticks and advance lines
  for (const { glyph, ox } of placed) {
    const nm = esc(glyph.name);
    out.push(`<line class="origin" data-glyph="${nm}" x1="${n(ox)}" y1="${n(sy(-0.04 * upm))}" x2="${n(ox)}" y2="${n(sy(0.04 * upm))}" stroke="#d94a4a" stroke-width="${n(stroke)}"/>`);
    out.push(`<line class="advance" data-glyph="${nm}" x1="${n(ox + glyph.advance)}" y1="${n(sy(minY))}" x2="${n(ox + glyph.advance)}" y2="${n(sy(maxY))}" stroke="#dddddd" stroke-width="${n(stroke)}"/>`);
  }
  // the outlines, on top
  for (const { glyph, ox } of placed) {
    const pt = (p: readonly [number, number]) => `${n(ox + p[0])} ${n(sy(p[1]))}`;
    const d = glyph.outline.contours.map((c) =>
      `M${pt(c.start)}${c.segments.map((s) => (s.type === "line" ? `L${pt(s.to)}` : `C${pt(s.c1)} ${pt(s.c2)} ${pt(s.to)}`)).join("")}Z`).join("");
    out.push(`<path class="glyph" data-glyph="${esc(glyph.name)}" fill-rule="nonzero" fill="#111111" d="${d}"/>`);
  }
  for (const { glyph, ox, minX, maxX } of placed)
    out.push(`<text class="caption" data-glyph="${esc(glyph.name)}" x="${n(ox + (minX + maxX) / 2)}" y="${n(sy(minY) + 2 * font)}" font-size="${n(font)}" text-anchor="middle" font-family="sans-serif" fill="#555555">${esc(glyph.name)}</text>`);
  out.push("</svg>");
  return out.join("\n") + "\n";
}
