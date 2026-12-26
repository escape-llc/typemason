"use client";
import { HStack, Text } from "#toolcrib";
import type { Inspected } from "@core/index.ts";
import { METRIC_TOKENS, type GlyphColors, type GuideId } from "./glyphview.ts";

// The drawing is raw SVG on purpose: toolcrib has no drawing components. Colours are the theme's CSS variables.
// Labels get a white halo so they stay readable over fills and lines.
export const HALO = { stroke: "hsl(0, 0%, 100%)", strokeWidth: 6, paintOrder: "stroke", strokeLinejoin: "round" } as const;
/** Ports of one instance that land on the same whole font unit share a label, one name per line. */
export const portGroups = (ports: readonly { name: string; at: readonly [number, number] }[]) => {
  const groups = new Map<string, { key: string; at: readonly [number, number]; names: string[] }>();
  for (const p of ports) {
    const key = `${Math.round(p.at[0])},${Math.round(p.at[1])}`;
    const g = groups.get(key);
    if (g) g.names.push(p.name); else groups.set(key, { key, at: p.at, names: [p.name] });
  }
  return [...groups.values()];
};
// The guide lines and their legend, shared by the glyph page and the edit screen so the two cannot drift apart.
export const GUIDES: { id: GuideId; label: string }[] = [{ id: "baseline", label: "Baseline" }, { id: "left", label: "Left edge" }, { id: "advance", label: "Advance" }, { id: "right", label: "Right edge" }, { id: "xheight", label: "x-height" }, { id: "cap", label: "Cap height" }, { id: "ascender", label: "Ascender" }, { id: "descender", label: "Descender" }];
export const metricY = (ins: Inspected, id: GuideId): number | undefined => (id in METRIC_TOKENS ? ins.scope?.[METRIC_TOKENS[id as keyof typeof METRIC_TOKENS]] : undefined);

/** The guide lines, inside the drawing's flipped group. `box` is the drawing's bounds in font units. */
export function GuideLines({ ins, box, colors }: { ins: Inspected; box: { x: number; y: number; w: number; h: number }; colors: GlyphColors }) {
  const guide = (x1: number, y1: number, x2: number, y2: number, id: GuideId) => <line key={id} data-guide={id} x1={x1} y1={y1} x2={x2} y2={y2} stroke={colors.guides[id]} strokeWidth={1} vectorEffect="non-scaling-stroke" />;
  return (
    <g data-layer="guides">
      {guide(box.x, 0, box.x + box.w, 0, "baseline")}
      {guide(0, box.y, 0, box.y + box.h, "left")}
      {guide(ins.advance, box.y, ins.advance, box.y + box.h, "advance")}
      {guide(ins.bbox.maxX, box.y, ins.bbox.maxX, box.y + box.h, "right")}
      {GUIDES.map((g) => { const y = metricY(ins, g.id); return y === undefined ? null : guide(box.x, y, box.x + box.w, y, g.id); })}
    </g>
  );
}

/** One swatch and name per guide that this glyph has. */
export function GuideLegend({ ins, colors }: { ins: Inspected; colors: GlyphColors }) {
  return (
    <HStack gap="md" wrap data-testid="guide-legend">
      {GUIDES.filter((g) => !(g.id in METRIC_TOKENS) || metricY(ins, g.id) !== undefined).map((g) => (
        <HStack key={g.id} gap="xs" align="center">
          {/* toolcrib has no colour swatch; a themed-size box with the guide's wheel colour. */}
          <span data-guide-swatch={g.id} data-color={colors.guides[g.id]} style={{ display: "inline-block", width: "0.75rem", height: "0.75rem", borderRadius: "var(--ai-radius-sm)", background: colors.guides[g.id] }} />
          <Text as="span" size="sm">{g.label}</Text>
        </HStack>
      ))}
    </HStack>
  );
}
