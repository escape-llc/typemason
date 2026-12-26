"use client";
import { useRef, useState } from "react";
import { Layers, ListChecks, ListTree, PencilRuler, Shapes, Stethoscope } from "lucide-react";
import { PageHeading } from "./PageHeading.tsx";
import { Accordion, Alert, Button, Checkbox, Content, HStack, Switch, Text, Toggle, ToggleGroup, VStack } from "#toolcrib";
import type { Inspected } from "@core/index.ts";
import { LAYERS, METRIC_TOKENS, centreLinePath, contourPath, glyphBox, glyphColors, layersKey, parseLayers, type GuideId, type LayerId } from "./glyphview.ts";

type Store = Pick<Storage, "getItem" | "setItem">;

// The drawing is raw SVG on purpose: toolcrib has no drawing components. Colours are the theme's CSS variables.
// Labels get a white halo so they stay readable over fills and lines.
const HALO = { stroke: "hsl(0, 0%, 100%)", strokeWidth: 6, paintOrder: "stroke", strokeLinejoin: "round" } as const;
/** Ports of one instance that land on the same whole font unit share a label, one name per line. */
const portGroups = (ports: readonly { name: string; at: readonly [number, number] }[]) => {
  const groups = new Map<string, { key: string; at: readonly [number, number]; names: string[] }>();
  for (const p of ports) {
    const key = `${Math.round(p.at[0])},${Math.round(p.at[1])}`;
    const g = groups.get(key);
    if (g) g.names.push(p.name); else groups.set(key, { key, at: p.at, names: [p.name] });
  }
  return [...groups.values()];
};
const r2 = (n: number) => Math.round(n * 100) / 100; // 2 decimals: the raw values carry float noise
const GUIDES: { id: GuideId; label: string }[] = [{ id: "baseline", label: "Baseline" }, { id: "left", label: "Left edge" }, { id: "advance", label: "Advance" }, { id: "right", label: "Right edge" }, { id: "xheight", label: "x-height" }, { id: "cap", label: "Cap height" }, { id: "ascender", label: "Ascender" }, { id: "descender", label: "Descender" }];
const metricY = (ins: Inspected, id: GuideId): number | undefined => (id in METRIC_TOKENS ? ins.scope?.[METRIC_TOKENS[id as keyof typeof METRIC_TOKENS]] : undefined);

const Heading = ({ icon: Icon, children }: { icon: typeof Layers; children: string }) => <HStack gap="sm" align="center"><Icon aria-hidden size={18} /><Text as="span" weight="bold">{children}</Text></HStack>;

export type KnotEditResult = { ok: true } | { ok: false; errors: string[] };
type Drag = { instance: string; index: number; x: number; y: number; moved: boolean };

export function GlyphView({ font, glyph, masters, inspect, workspace, storage, editKnot, lockedKnots, onEdit }: {
  font: string; glyph: string; masters: string[]; inspect(master: string): Inspected; workspace: string; storage?: Store;
  /** Called once when a knot is released after a drag, with the drop in font units. */
  editKnot?(instance: string, knotIndex: number, drop: { x: number; y: number }, master: string): Promise<KnotEditResult>;
  /** Knots that cannot be dragged, keyed `${instance}:${knotIndex}`, with the reason. */
  lockedKnots?: Record<string, string>;
  /** Opens the edit screen for this glyph. Without it there is no Edit button. */
  onEdit?(): void;
}) {
  const store: Store = storage ?? localStorage;
  const [master, setMaster] = useState(masters[0] ?? "");
  const [layers, setLayers] = useState(() => parseLayers(store.getItem(layersKey(workspace))));
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const ins = inspect(master);
  const box = glyphBox(ins);
  const toggle = (id: LayerId, on: boolean) => {
    const next = { ...layers, [id]: on };
    setLayers(next);
    store.setItem(layersKey(workspace), JSON.stringify(next));
  };
  const colors = glyphColors(ins.instances.length);
  const colorOf = (id: string) => colors.parts[ins.instances.findIndex((i) => i.id === id)]!;
  const shown = ins.instances.filter((i) => !hidden.has(i.id));
  const strokes = shown.filter((i) => i.kind === "stroke");
  const pick = (id: string) => setSelected((cur) => (cur === id ? null : id));
  const dim = (id: string) => (selected !== null && selected !== id ? 0.35 : 1);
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
    const result = await editKnot(d.instance, d.index, { x: d.x, y: d.y }, master);
    setErrors(result.ok ? [] : result.errors);
  };
  const guide = (x1: number, y1: number, x2: number, y2: number, id: GuideId) => <line key={id} data-guide={id} x1={x1} y1={y1} x2={x2} y2={y2} stroke={colors.guides[id]} strokeWidth={1} vectorEffect="non-scaling-stroke" />;
  return (
    <Content gap="md">
      <PageHeading icon={Shapes}>Glyph {glyph} ({font})</PageHeading>
      {onEdit && <HStack><Button variant="outline" size="sm" leadingIcon={<PencilRuler aria-hidden size={14} />} onClick={onEdit}>Edit</Button></HStack>}
      {masters.length > 1 && (
        <ToggleGroup aria-label="Master" type="single" value={master} onChange={(v) => { const n = Array.isArray(v) ? v[0] : v; if (n) { setMaster(n); setSelected(null); } }} options={masters.map((m) => ({ value: m, label: m }))} />
      )}
      {/* toolcrib has no fixed-size surface: a raw box keeps the drawing from shrinking in the flex column. Theme variables only. */}
      <div data-testid="drawing-area" style={{ userSelect: "none", width: "100%", height: "24rem", minHeight: "24rem", flexShrink: 0, background: "var(--ai-bg-surface)", border: "0.0625rem solid var(--ai-border)", borderRadius: "var(--ai-radius-sm)" }}>
          <svg role="img" onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setBoth(null)} aria-label={`${glyph} ${master}`} viewBox={`${box.x} ${-(box.y + box.h)} ${box.w} ${box.h}`} width="100%" height="100%">
            <g transform="scale(1,-1)">
              {layers.guides && (
                <g data-layer="guides">
                  {guide(box.x, 0, box.x + box.w, 0, "baseline")}
                  {guide(0, box.y, 0, box.y + box.h, "left")}
                  {guide(ins.advance, box.y, ins.advance, box.y + box.h, "advance")}
                  {guide(ins.bbox.maxX, box.y, ins.bbox.maxX, box.y + box.h, "right")}
                  {GUIDES.map((g) => { const y = metricY(ins, g.id); return y === undefined ? null : guide(box.x, y, box.x + box.w, y, g.id); })}
                </g>
              )}
              {layers.outline && (
                <g data-layer="outline">
                  {shown.flatMap((i) => i.outline.map((c) => (
                    <path key={c.id} data-part={i.id} data-selected={selected === i.id ? "true" : "false"} d={contourPath(c)} fill={colorOf(i.id).fill} stroke={colorOf(i.id).stroke}
                      strokeWidth={selected === i.id ? 4 : 2} opacity={dim(i.id)} vectorEffect="non-scaling-stroke" style={{ cursor: "pointer" }} onClick={() => pick(i.id)} />
                  )))}
                </g>
              )}
              {layers.skeleton && (
                <g data-layer="skeleton">
                  {strokes.map((i) => <path key={i.id} data-part={i.id} d={centreLinePath(i)} fill="none" stroke={colorOf(i.id).stroke} strokeWidth={2} opacity={dim(i.id)} vectorEffect="non-scaling-stroke" />)}
                </g>
              )}
              {layers.handles && (
                <g data-layer="handles">
                  {strokes.flatMap((i) => i.knots.flatMap((k, n) => [k.handleIn, k.handleOut].map((h, w) => h && (
                    <g key={`${i.id}.${n}.${w}`}><line data-part={i.id} x1={k.at[0]} y1={k.at[1]} x2={h[0]} y2={h[1]} stroke={colors.handles} strokeWidth={1} vectorEffect="non-scaling-stroke" /><circle data-part={i.id} cx={h[0]} cy={h[1]} r={6} fill={colors.handles} /></g>
                  ))))}
                </g>
              )}
              {layers.knots && (
                <g data-layer="knots">
                  {strokes.flatMap((i) => i.knots.map((k, n) => {
                    const locked = lockedKnots?.[`${i.id}:${n}`] !== undefined;
                    const here = drag && drag.instance === i.id && drag.index === n ? drag : null;
                    return (
                      <circle key={`${i.id}.${n}`} data-part={i.id} data-testid={`knot-${i.id}-${n}`} data-locked={locked ? "true" : undefined}
                        cx={here ? here.x : k.at[0]} cy={here ? here.y : k.at[1]} r={locked ? 11 : 8} fill={locked ? colors.locked : colorOf(i.id).stroke} stroke={locked ? colorOf(i.id).stroke : undefined} strokeWidth={locked ? 3 : undefined}
                        onPointerDown={locked ? undefined : (e) => { e.currentTarget.ownerSVGElement?.setPointerCapture?.(e.pointerId); setBoth({ instance: i.id, index: n, x: k.at[0], y: k.at[1], moved: false }); }} />
                    );
                  }))}
                </g>
              )}
              {layers.labels && (
                <g data-layer="labels">
                  {strokes.flatMap((i) => i.knots.map((k, n) => (
                    <text key={`${i.id}.${n}`} data-testid={`label-${i.id}-${n}`} data-part={i.id} data-locked={lockedKnots?.[`${i.id}:${n}`] !== undefined ? "true" : undefined}
                      transform={`translate(${k.at[0] + 16},${k.at[1] + 16}) scale(1,-1)`} fontSize={40} fontWeight="bold" fill={colors.labels.knot} {...HALO} opacity={dim(i.id)} pointerEvents="none">{k.name ?? n}</text>
                  )))}
                  {layers.ports && shown.flatMap((i) => portGroups(i.ports).map((g) => (
                    <text key={`${i.id}.p.${g.key}`} data-part={i.id} transform={`translate(${g.at[0] - 16},${g.at[1] - 44}) scale(1,-1)`} textAnchor="end" fontSize={40} fontWeight="bold" fontStyle="italic" fill={colors.labels.port} {...HALO} opacity={dim(i.id)} pointerEvents="none">
                      {g.names.map((name, n) => <tspan key={name} x="0" dy={n === 0 ? undefined : "1.1em"} data-testid={`label-port-${i.id}-${name}`}>{name}</tspan>)}
                    </text>
                  )))}
                </g>
              )}
              {layers.ports && (
                <g data-layer="ports">
                  {shown.flatMap((i) => i.ports.map((p) => <circle key={`${i.id}.${p.name}`} data-part={i.id} cx={p.at[0]} cy={p.at[1]} r={14} fill="none" stroke={colors.ports} strokeDasharray="6 4" strokeWidth={3} opacity={dim(i.id)} vectorEffect="non-scaling-stroke" />))}
                </g>
              )}
            </g>
          </svg>
      </div>
      {errors.length > 0 && <Alert subtheme="error"><Alert.Description>{errors.map((m) => <div key={m}>{m}</div>)}</Alert.Description></Alert>}
      {layers.diagnostics && ins.diagnostics.some((d) => d.severity === "error") && <Alert subtheme="error"><Alert.Description>This glyph has errors; the drawing shows what could be built.</Alert.Description></Alert>}
      <Accordion type="multiple" defaultValue={["layers", "parts", "details", "diagnostics"]} items={[
        { value: "layers", title: <Heading icon={Layers}>Layers</Heading>, content: <VStack gap="md">
              <HStack gap="md" wrap>
                {LAYERS.map((l) => <Switch key={l.id} label={l.label} checked={layers[l.id]} onChange={(on) => toggle(l.id, on)} />)}
              </HStack>
              {layers.guides && (
                <HStack gap="md" wrap data-testid="guide-legend">
                  {GUIDES.filter((g) => !(g.id in METRIC_TOKENS) || metricY(ins, g.id) !== undefined).map((g) => (
                    <HStack key={g.id} gap="xs" align="center">
                      {/* toolcrib has no colour swatch; a themed-size box with the guide's wheel colour. */}
                      <span data-guide-swatch={g.id} data-color={colors.guides[g.id]} style={{ display: "inline-block", width: "0.75rem", height: "0.75rem", borderRadius: "var(--ai-radius-sm)", background: colors.guides[g.id] }} />
                      <Text as="span" size="sm">{g.label}</Text>
                    </HStack>
                  ))}
                </HStack>
              )}
        </VStack> },
        { value: "parts", title: <Heading icon={ListChecks}>Parts</Heading>, content: (
              <VStack gap="sm" data-testid="parts-list">
                {ins.instances.map((i) => (
                  <HStack key={i.id} gap="md" align="center" data-testid={`part-row-${i.id}`}>
                    {/* toolcrib has no colour swatch; a themed-size box with the part's wheel colour. */}
                    <span data-testid={`part-swatch-${i.id}`} data-color={colorOf(i.id).stroke} style={{ display: "inline-block", width: "0.75rem", height: "0.75rem", borderRadius: "var(--ai-radius-sm)", background: colorOf(i.id).stroke }} />
                    <Checkbox label={`Show ${i.id}`} checked={!hidden.has(i.id)} onChange={(on) => setHidden((h) => { const n = new Set(h); if (on) n.delete(i.id); else n.add(i.id); return n; })} />
                    <Text as="span" size="sm" mono>{i.id}: {i.part}, {i.pointCount} points</Text>
                    <Toggle pressed={selected === i.id} onPressedChange={() => pick(i.id)}>Select {i.id}</Toggle>
                  </HStack>
                ))}
              </VStack>
        ) },
        { value: "details", title: <Heading icon={ListTree}>Details</Heading>, content: (
              <VStack gap="sm" data-testid="details">
                {shown.map((i) => (
                  <VStack key={i.id} gap="xs" data-testid={`details-${i.id}`} data-selected={selected === i.id ? "true" : "false"}>
                    <Text as="p" size="sm" weight={selected === i.id ? "bold" : undefined}>{i.id} ({i.part})</Text>
                    {i.knots.map((k, n) => (
                <VStack key={`k${n}`} gap="xs">
                  <Text as="p" size="sm" mono data-testid={`detail-knot-${i.id}-${n}`}>knot {k.name ?? n}: at {r2(k.at[0])}, {r2(k.at[1])} · dir {r2(k.dir)} · width {r2(k.width)}</Text>
                  {layers.knots && lockedKnots?.[`${i.id}:${n}`] !== undefined && <Text as="p" size="sm" tone="secondary" data-testid={`detail-lock-${i.id}-${n}`}>{lockedKnots[`${i.id}:${n}`]}</Text>}
                </VStack>
              ))}
                    {i.ports.map((p) => <Text key={`p${p.name}`} as="p" size="sm" mono data-testid={`detail-port-${i.id}-${p.name}`}>port {p.name}: at {r2(p.at[0])}, {r2(p.at[1])}</Text>)}
                  </VStack>
                ))}
              </VStack>
        ) },
        { value: "diagnostics", title: <Heading icon={Stethoscope}>Diagnostics</Heading>, content: <VStack gap="sm">
              <VStack gap="sm">
                <Text as="p" size="sm" tone="secondary">advance {ins.advance} · lsb {ins.lsb} · rsb {ins.rsb}</Text>
                {layers.diagnostics && (ins.diagnostics.length === 0
                  ? <Text as="p" size="sm">No problems</Text>
                  : <ul data-testid="diagnostics">{ins.diagnostics.map((d, n) => <li key={n}>{d.message}</li>)}</ul>)}
              </VStack>
        </VStack> },
      ]} />
    </Content>
  );
}