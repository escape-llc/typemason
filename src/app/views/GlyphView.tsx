"use client";
import { useState } from "react";
import { Alert, Content, HStack, Switch, Text, ToggleGroup, VStack } from "#toolcrib";
import type { Inspected } from "@core/index.ts";
import { LAYERS, centreLinePath, contourPath, glyphBox, layersKey, parseLayers, type LayerId } from "./glyphview.ts";

type Store = Pick<Storage, "getItem" | "setItem">;

// The drawing is raw SVG on purpose: toolcrib has no drawing components. Colours are the theme's CSS variables.
const INK = "var(--ai-text-primary)", ACCENT = "var(--ai-color-primary)", MUTED = "var(--ai-border)", WARN = "var(--ai-subtheme-error)";

export function GlyphView({ font, glyph, masters, inspect, workspace, storage }: {
  font: string; glyph: string; masters: string[]; inspect(master: string): Inspected; workspace: string; storage?: Store;
}) {
  const store: Store = storage ?? localStorage;
  const [master, setMaster] = useState(masters[0] ?? "");
  const [layers, setLayers] = useState(() => parseLayers(store.getItem(layersKey(workspace))));
  const ins = inspect(master);
  const box = glyphBox(ins);
  const toggle = (id: LayerId, on: boolean) => {
    const next = { ...layers, [id]: on };
    setLayers(next);
    store.setItem(layersKey(workspace), JSON.stringify(next));
  };
  const strokes = ins.instances.filter((i) => i.kind === "stroke");
  const knots = strokes.flatMap((i) => i.knots);
  const guide = (x1: number, y1: number, x2: number, y2: number, key: string) => <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={MUTED} strokeWidth={2} vectorEffect="non-scaling-stroke" />;
  return (
    <Content gap="md">
      <h2>Glyph {glyph} ({font})</h2>
      {masters.length > 1 && (
        <ToggleGroup aria-label="Master" type="single" value={master} onChange={(v) => { const n = Array.isArray(v) ? v[0] : v; if (n) setMaster(n); }} options={masters.map((m) => ({ value: m, label: m }))} />
      )}
      <HStack gap="md" wrap>
        {LAYERS.map((l) => <Switch key={l.id} label={l.label} checked={layers[l.id]} onChange={(on) => toggle(l.id, on)} />)}
      </HStack>
      <svg role="img" aria-label={`${glyph} ${master}`} viewBox={`${box.x} ${-(box.y + box.h)} ${box.w} ${box.h}`} width="100%" height="24rem">
        <g transform="scale(1,-1)">
          {layers.guides && (
            <g data-layer="guides">
              {guide(box.x, 0, box.x + box.w, 0, "base")}
              {guide(0, box.y, 0, box.y + box.h, "lsb")}
              {guide(ins.advance, box.y, ins.advance, box.y + box.h, "adv")}
              {guide(ins.bbox.maxX, box.y, ins.bbox.maxX, box.y + box.h, "rsb")}
            </g>
          )}
          {layers.outline && (
            <g data-layer="outline">
              {ins.instances.flatMap((i) => i.outline.map((c) => <path key={c.id} d={contourPath(c)} fill={INK} fillOpacity={0.25} stroke={INK} strokeWidth={2} vectorEffect="non-scaling-stroke" />))}
            </g>
          )}
          {layers.skeleton && (
            <g data-layer="skeleton">
              {strokes.map((i) => <path key={i.id} d={centreLinePath(i)} fill="none" stroke={ACCENT} strokeWidth={2} vectorEffect="non-scaling-stroke" />)}
            </g>
          )}
          {layers.handles && (
            <g data-layer="handles">
              {strokes.flatMap((i) => i.knots.flatMap((k, n) => [k.handleIn, k.handleOut].map((h, w) => h && (
                <g key={`${i.id}.${n}.${w}`}><line x1={k.at[0]} y1={k.at[1]} x2={h[0]} y2={h[1]} stroke={ACCENT} strokeWidth={1} vectorEffect="non-scaling-stroke" /><circle cx={h[0]} cy={h[1]} r={6} fill={ACCENT} /></g>
              ))))}
            </g>
          )}
          {layers.knots && <g data-layer="knots">{knots.map((k, n) => <circle key={n} cx={k.at[0]} cy={k.at[1]} r={8} fill={ACCENT} />)}</g>}
          {layers.ports && (
            <g data-layer="ports">
              {ins.instances.flatMap((i) => i.ports.map((p) => <circle key={`${i.id}.${p.name}`} cx={p.at[0]} cy={p.at[1]} r={7} fill="none" stroke={WARN} strokeWidth={2} vectorEffect="non-scaling-stroke" />))}
            </g>
          )}
        </g>
      </svg>
      <VStack gap="sm">
        <Text as="p" size="sm" tone="secondary">advance {ins.advance} · lsb {ins.lsb} · rsb {ins.rsb}</Text>
        {ins.instances.map((i) => <Text key={i.id} as="p" size="sm" mono>{i.id}: {i.part}, {i.pointCount} points</Text>)}
        {layers.diagnostics && (ins.diagnostics.length === 0
          ? <Text as="p" size="sm">No problems</Text>
          : <ul>{ins.diagnostics.map((d, n) => <li key={n}>{d.message}</li>)}</ul>)}
      </VStack>
      {layers.diagnostics && ins.diagnostics.some((d) => d.severity === "error") && <Alert subtheme="error"><Alert.Description>This glyph has errors; the drawing shows what could be built.</Alert.Description></Alert>}
    </Content>
  );
}