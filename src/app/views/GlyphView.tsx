"use client";
import { useRef, useState } from "react";
import { Alert, Content, HStack, Switch, Text, ToggleGroup, VStack } from "#toolcrib";
import type { Inspected } from "@core/index.ts";
import { LAYERS, centreLinePath, contourPath, glyphBox, layersKey, parseLayers, type LayerId } from "./glyphview.ts";

type Store = Pick<Storage, "getItem" | "setItem">;

// The drawing is raw SVG on purpose: toolcrib has no drawing components. Colours are the theme's CSS variables.
const INK = "var(--ai-text-primary)", ACCENT = "var(--ai-color-primary)", MUTED = "var(--ai-border)", WARN = "var(--ai-subtheme-error)";

export type KnotEditResult = { ok: true } | { ok: false; errors: string[] };
type Drag = { instance: string; index: number; x: number; y: number; moved: boolean };

export function GlyphView({ font, glyph, masters, inspect, workspace, storage, editKnot, lockedKnots }: {
  font: string; glyph: string; masters: string[]; inspect(master: string): Inspected; workspace: string; storage?: Store;
  /** Called once when a knot is released after a drag, with the drop in font units. */
  editKnot?(instance: string, knotIndex: number, drop: { x: number; y: number }): Promise<KnotEditResult>;
  /** Knots that cannot be dragged, keyed `${instance}:${knotIndex}`, with the reason. */
  lockedKnots?: Record<string, string>;
}) {
  const store: Store = storage ?? localStorage;
  const [master, setMaster] = useState(masters[0] ?? "");
  const [layers, setLayers] = useState(() => parseLayers(store.getItem(layersKey(workspace))));
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const ins = inspect(master);
  const box = glyphBox(ins);
  const toggle = (id: LayerId, on: boolean) => {
    const next = { ...layers, [id]: on };
    setLayers(next);
    store.setItem(layersKey(workspace), JSON.stringify(next));
  };
  const strokes = ins.instances.filter((i) => i.kind === "stroke");
  // Client pixels to font units: the viewBox maps onto the svg's box, and the drawing is flipped in y.
  const toFont = (svg: SVGSVGElement, clientX: number, clientY: number) => {
    const r = svg.getBoundingClientRect(), [vx, vy, vw, vh] = (svg.getAttribute("viewBox") ?? "0 0 1 1").split(/\s+/).map(Number) as [number, number, number, number];
    return { x: vx + ((clientX - r.left) / r.width) * vw, y: -(vy + ((clientY - r.top) / r.height) * vh) };
  };
  const setBoth = (d: Drag | null) => { dragRef.current = d; setDrag(d); };
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (d) setBoth({ ...d, ...toFont(e.currentTarget, e.clientX, e.clientY), moved: true });
  };
  const onUp = async () => {
    const d = dragRef.current;
    if (!d) return;
    setBoth(null);
    if (!d.moved || !editKnot) return;
    const result = await editKnot(d.instance, d.index, { x: d.x, y: d.y });
    setErrors(result.ok ? [] : result.errors);
  };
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
      <svg role="img" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setBoth(null)} aria-label={`${glyph} ${master}`} viewBox={`${box.x} ${-(box.y + box.h)} ${box.w} ${box.h}`} width="100%" height="24rem">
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
          {layers.knots && (
            <g data-layer="knots">
              {strokes.flatMap((i) => i.knots.map((k, n) => {
                const locked = lockedKnots?.[`${i.id}:${n}`] !== undefined;
                const here = drag && drag.instance === i.id && drag.index === n ? drag : null;
                return (
                  <circle key={`${i.id}.${n}`} data-testid={`knot-${i.id}-${n}`} data-locked={locked ? "true" : undefined}
                    cx={here ? here.x : k.at[0]} cy={here ? here.y : k.at[1]} r={8} fill={locked ? MUTED : ACCENT}
                    onPointerDown={locked ? undefined : (e) => { e.currentTarget.ownerSVGElement?.setPointerCapture?.(e.pointerId); setBoth({ instance: i.id, index: n, x: k.at[0], y: k.at[1], moved: false }); }} />
                );
              }))}
            </g>
          )}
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
      {layers.knots && Object.values(lockedKnots ?? {}).map((reason) => <Text key={reason} as="p" size="sm" tone="secondary">{reason}</Text>)}
      {errors.length > 0 && <Alert subtheme="error"><Alert.Description>{errors.map((m) => <div key={m}>{m}</div>)}</Alert.Description></Alert>}
      {layers.diagnostics && ins.diagnostics.some((d) => d.severity === "error") && <Alert subtheme="error"><Alert.Description>This glyph has errors; the drawing shows what could be built.</Alert.Description></Alert>}
    </Content>
  );
}