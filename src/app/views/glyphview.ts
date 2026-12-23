// Pure helpers for the glyph view (issue #96 slice A): layers, SVG path text, the drawing box, and remembered visibility.
import type { Contour } from "@core/contracts.ts";
import type { Inspected, InspectedInstance } from "@core/index.ts";

export type LayerId = "outline" | "skeleton" | "knots" | "handles" | "ports" | "guides" | "diagnostics";
export const LAYERS: { id: LayerId; label: string; on: boolean }[] = [
  { id: "outline", label: "Outline", on: true },
  { id: "skeleton", label: "Skeleton", on: true },
  { id: "knots", label: "Knots", on: true },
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
  const minY = Math.min(ins.bbox.minY, 0), maxY = Math.max(ins.bbox.maxY, 0);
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