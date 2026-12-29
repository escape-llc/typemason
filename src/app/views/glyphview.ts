// Pure helpers for the glyph view (issue #96 slice A): layers, SVG path text, the drawing box, and remembered visibility.
import type { Contour } from "@core/contracts.ts";
import type { Inspected, InspectedInstance } from "@core/index.ts";

export type LayerId = "outline" | "skeleton" | "knots" | "labels" | "handles" | "ports" | "guides" | "diagnostics";
export const LAYERS: { id: LayerId; label: string; on: boolean }[] = [
  { id: "outline", label: "Outline", on: true },
  { id: "skeleton", label: "Skeleton", on: true },
  { id: "knots", label: "Knots", on: true },
  { id: "labels", label: "Labels", on: true },
  { id: "handles", label: "Handles", on: false },
  { id: "ports", label: "Ports", on: false },
  { id: "guides", label: "Guides", on: true },
  { id: "diagnostics", label: "Diagnostics", on: true },
];

/** Integers as they are; others to 3 decimals without trailing zeros. */
const num = (n: number): string => String(Math.round(n * 1000) / 1000);
const pt = (p: readonly [number, number]): string => `${num(p[0])} ${num(p[1])}`;

export function contourPath(c: Contour): string {
  const parts = [`M ${pt(c.start)}`];
  for (const s of c.segments) parts.push(s.type === "line" ? `L ${pt(s.to)}` : `C ${pt(s.c1)} ${pt(s.c2)} ${pt(s.to)}`);
  parts.push("Z");
  return parts.join(" ");
}

/** The centre line through a stroke's knots: a curve where the handles on both ends exist, else a line. A shape has none. */
export function centreLinePath(inst: InspectedInstance): string {
  const ks = inst.knots;
  if (inst.kind !== "stroke" || ks.length === 0) return "";
  const seg = (a: (typeof ks)[number], b: (typeof ks)[number]) =>
    a.handleOut && b.handleIn ? `C ${pt(a.handleOut)} ${pt(b.handleIn)} ${pt(b.at)}` : `L ${pt(b.at)}`;
  const parts = [`M ${pt(ks[0]!.at)}`];
  for (let i = 1; i < ks.length; i++) parts.push(seg(ks[i - 1]!, ks[i]!));
  if (inst.closed) parts.push(seg(ks[ks.length - 1]!, ks[0]!), "Z");
  return parts.join(" ");
}

/** The area to draw, in font coordinates (y up): the glyph's box plus the baseline and the advance, grown by `pad`. */
export function glyphBox(ins: Inspected, pad = 100): { x: number; y: number; w: number; h: number } {
  const minX = Math.min(ins.bbox.minX, 0), maxX = Math.max(ins.bbox.maxX, ins.advance);
  let minY = Math.min(ins.bbox.minY, 0), maxY = Math.max(ins.bbox.maxY, 0);
  for (const token of Object.values(METRIC_TOKENS)) {
    const v = ins.scope?.[token];
    if (v !== undefined) { minY = Math.min(minY, v); maxY = Math.max(maxY, v); }
  }
  return { x: minX - pad, y: minY - pad, w: maxX - minX + 2 * pad, h: maxY - minY + 2 * pad };
}

export const layersKey = (workspace: string): string => `typemason.layers:${workspace}`;

export function parseLayers(json: string | null): Record<LayerId, boolean> {
  const out = Object.fromEntries(LAYERS.map((l) => [l.id, l.on])) as Record<LayerId, boolean>;
  if (json === null) return out;
  let v: unknown;
  try { v = JSON.parse(json); } catch { return out; }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return out;
  for (const l of LAYERS) { const x = (v as Record<string, unknown>)[l.id]; if (typeof x === "boolean") out[l.id] = x; }
  return out;
}
/** `n` hues in degrees, evenly spaced round the colour wheel, starting at 0. */
export const wheelHues = (n: number): number[] => Array.from({ length: n }, (_, i) => (i * 360) / n);

export type GuideId = "baseline" | "left" | "advance" | "right" | "xheight" | "cap" | "ascender" | "descender";
/** The horizontal metric guides: the glyph scope token each one reads. */
export const METRIC_TOKENS: Record<"xheight" | "cap" | "ascender" | "descender", string> = { xheight: "x_height", cap: "cap_height", ascender: "ascender", descender: "descender" };
export interface GlyphColors {
  guides: Record<GuideId, string>;
  handles: string;
  locked: string;
  ports: string;
  /** Neutral (no hue), high-contrast text colours for the labels. */
  labels: { knot: string; port: string };
  parts: { fill: string; stroke: string }[];
}

const stroke = (h: number) => `hsl(${h}, 70%, 40%)`;
const tint = (h: number) => `hsla(${h}, 70%, 50%, 0.25)`; // translucent so the overlay shows through
const soft = (h: number) => `hsl(${h}, 45%, 62%)`; // underlay: guides
const bold = (h: number) => `hsl(${h}, 90%, 36%)`; // overlay: handles, locked knots, ports

/**
 * Every colour in the glyph view, all from one wheel of `11 + partCount` hues, so no two things share a hue.
 * The parts are spread evenly round the whole wheel (part k takes slot round(k * N / P), N the wheel size, P the part count),
 * so their hues are far apart. The eleven other colours (eight guides, handles, locked knots, ports) fill the slots the parts
 * leave free, lowest first, in that order.
 */
export function glyphColors(partCount: number): GlyphColors {
  const n = 11 + partCount;
  const w = wheelHues(n);
  const partSlots = Array.from({ length: partCount }, (_, k) => Math.round((k * n) / partCount));
  const taken = new Set(partSlots);
  const free: number[] = [];
  for (let s = 0; s < n; s++) if (!taken.has(s)) free.push(s);
  const h = (i: number) => w[free[i]!]!;
  return {
    guides: { baseline: soft(h(0)), left: soft(h(1)), advance: soft(h(2)), right: soft(h(3)), xheight: soft(h(4)), cap: soft(h(5)), ascender: soft(h(6)), descender: soft(h(7)) },
    handles: bold(h(8)),
    locked: bold(h(9)),
    ports: bold(h(10)),
    labels: { knot: "hsl(0, 0%, 8%)", port: "hsl(0, 0%, 30%)" },
    parts: partSlots.map((s) => ({ fill: tint(w[s]!), stroke: stroke(w[s]!) })),
  };
}
