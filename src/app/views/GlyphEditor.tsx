"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Layers, ListChecks, PencilRuler, Redo2, RotateCcw, Save, Undo2 } from "lucide-react";
import { PageHeading } from "./PageHeading.tsx";
import { Accordion, Alert, Button, Checkbox, HStack, Input, Switch, Text, ToggleGroup, Toolbar, Tooltip, UIGroup, VStack } from "#toolcrib";
import { DrawingRow, PanelToggle, SidePanel, ZoomControls, areaStyle, pageStyle, useDrawingView, useSidePanel } from "./DrawingViewport.tsx";
import { ANGLE_STEPS, DEFAULT_ANGLE_STEP, SCALE_STEP, TENSION_STEP, dragCornerHandle, dragHandle, planKnotHandleEdit, planParamEdit, planParamRemove, snapCornerDrag, snapHandleDrag, type Inspected, type KnotHandleEdit } from "@core/index.ts";
import { canRedo, canUndo, isDirty, markSaved, newHistory, record, redo, undo, type History } from "./editHistory.ts";
import { LAYERS, centreLinePath, contourPath, glyphBox, glyphColors, layersKey, parseLayers, type LayerId } from "./glyphview.ts";
import { GuideLegend, GuideLines, HALO, portGroups } from "./GlyphGuides.tsx";

export type SaveResult = { ok: true } | { ok: false; errors: string[] };
type Pt = readonly [number, number];
type Active = { instance: string; index: number };
type Press = { kind: "knot"; instance: string; index: number; moved: boolean; sx: number; sy: number };
const CLICK_SLOP_PX = 4; // a press that ends closer than this to where it began is a click, not a drag (real mice jitter)
/** The text being typed into one part param, not yet committed. */
type Draft = { instance: string; param: string; text: string };
type HandleDrag = { kind: "handle"; side: "in" | "out"; from: Pt; x: number; y: number; moved: boolean };

type Snapped = { ok: true; mode: "locked"; dir: number; tension: number; capped: boolean } | { ok: true; mode: "unlocked"; side: "in" | "out"; turn: number; scale: number; capped: boolean } | { ok: false; error: string };

const errorMessages = (ins: Inspected | null) => new Set((ins?.diagnostics ?? []).filter((d) => d.severity === "error").map((d) => d.message));

/**
 * The edit screen: a large drawing of one Glyph where one knot at a time is active and its two handles can be dragged
 * (rotate writes the knot's dir, scale writes its tension). Edits live in memory as an undo/redo history and reach the
 * file only through Save.
 */
type Store = Pick<Storage, "getItem" | "setItem">;
/** The layers the editor offers a switch for. Knots and handles are always drawn here: they are what is being edited. */
const EDIT_LAYERS = LAYERS.filter((l) => l.id !== "knots" && l.id !== "handles");

export function GlyphEditor({ font, glyph, masters, source, inspectSource, save, onClose, onDirtyChange, workspace = "", storage }: {
  font: string; glyph: string; masters: string[]; source: string;
  inspectSource(text: string, master: string): Inspected | null;
  save(text: string): Promise<SaveResult>;
  onClose(): void;
  /** Called whenever there are unsaved edits or not, and with false when the screen goes away. */
  onDirtyChange?(dirty: boolean): void;
  /** Where the layer switches are stored, shared with the glyph page. */
  workspace?: string; storage?: Store;
}) {
  const [history, setHistory] = useState<History>(() => newHistory(source));
  const [master, setMaster] = useState(masters[0] ?? "");
  const [active, setActive] = useState<Active | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [gesture, setGesture] = useState<Press | HandleDrag | null>(null);
  const gestureRef = useRef<Press | HandleDrag | null>(null);
  const swallowClick = useRef(false);
  const store: Store = storage ?? localStorage;
  const [layers, setLayers] = useState(() => parseLayers(store.getItem(layersKey(workspace))));
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const toggleLayer = (id: LayerId, on: boolean) => {
    // Store the whole map: the knots and handles settings of the glyph page stay as they were.
    const next = { ...layers, [id]: on };
    setLayers(next);
    store.setItem(layersKey(workspace), JSON.stringify(next));
  };
  const showPart = (id: string, on: boolean) => {
    setHidden((h) => { const n = new Set(h); if (on) n.delete(id); else n.add(id); return n; });
    if (!on) setActive((a) => (a && a.instance === id ? null : a));
  };
  const [angleStep, setAngleStep] = useState<number>(DEFAULT_ANGLE_STEP);
  const [unlock, setUnlock] = useState(false); // never stored: off whenever the screen opens
  const setG = (g: Press | HandleDrag | null) => { gestureRef.current = g; setGesture(g); };

  const ins = useMemo(() => inspectSource(history.present, master), [inspectSource, history.present, master]);
  const dirty = isDirty(history);
  const colors = glyphColors(ins?.instances.length ?? 0);
  const strokes = (ins?.instances ?? []).filter((i) => i.kind === "stroke");
  const activeInst = active ? strokes.find((i) => i.id === active.instance) : undefined;
  const activeKnot = active && activeInst ? activeInst.knots[active.index] : undefined; // gone after an undo: nothing is active
  // One chain for the live preview and for the release, so what you see while dragging is what lands: snap, write into the text, refuse anything that adds an error.
  // The cheap half: where the drag lands once snapped. Many pointer moves land on the same snapped result.
  // Locked (the default) a drag writes the knot's dir and tension; unlocked it writes the dragged side's turn and scale (K08: never on an open stroke's end knots).
  const atEnd = !!active && !!activeInst && !activeInst.closed && (active.index === 0 || active.index === activeInst.knots.length - 1);
  const unlocked = unlock && !atEnd;
  const snapDrag = (g: HandleDrag): Snapped => {
    if (!ins || !active || !activeInst || !activeKnot) return { ok: false as const, error: "" };
    const stroke = { closed: activeInst.closed, tension: activeInst.tension ?? 0, knots: activeInst.knots };
    if (unlocked) {
      const d = snapCornerDrag(dragCornerHandle(stroke, active.index, g.side, [g.x, g.y]), { angleStep, scaleStep: SCALE_STEP });
      return d.ok ? { ok: true, mode: "unlocked", side: g.side, turn: d.turn, scale: d.scale, capped: d.capped } : d;
    }
    const d = snapHandleDrag(dragHandle(stroke, active.index, g.side, [g.x, g.y]), { angleStep, tensionStep: TENSION_STEP }); // always snapped: free-hand drags deform curves
    return d.ok ? { ok: true, mode: "locked", dir: d.dir, tension: d.tension, capped: d.capped } : d;
  };
  // The dear half: write the edit into the text and inspect it (reloads the foundry), refusing anything that adds an error.
  // Inspect an edited text and refuse it with a specific reason: the errors the edit adds, each under what was edited.
  const checkEdited = (text: string, label: string): { ok: true; ins: Inspected } | { ok: false; errors: string[] } => {
    const after = inspectSource(text, master);
    if (!after) return { ok: false, errors: [`${label}: the edited glyph could not be inspected, so the edit cannot be checked and was not made`] };
    const before = errorMessages(ins);
    const added = [...errorMessages(after)].filter((m) => !before.has(m));
    if (added.length > 0) return { ok: false, errors: added.map((m) => `${label}: ${m}`) };
    if (after.instances.length === 0 && (ins?.instances.length ?? 0) > 0) return { ok: false, errors: [`${label}: the foundry builds nothing from the edited glyph; expected the glyph to keep its parts`] };
    return { ok: true, ins: after };
  };
  const planEdit = (edit: KnotHandleEdit): { ok: true; source: string; ins: Inspected } | { ok: false; errors: string[] } => {
    if (!ins || !active) return { ok: false, errors: [`Glyph ${glyph}: there is no knot to edit; select a knot first`] };
    const label = `Glyph ${glyph}, instance ${active.instance}, knot #${active.index} (${edit.smooth ? "Make smooth" : "handle drag"})`;
    const plan = planKnotHandleEdit(history.present, glyph, active.instance, active.index, edit, { values: ins.scope ?? {} });
    if (!plan.ok) return { ok: false, errors: plan.errors };
    const checked = checkEdited(plan.source, label);
    if (!checked.ok) return checked;
    return { ok: true, source: plan.source, ins: checked.ins };
  };
  const planSnapped = (d: Extract<Snapped, { ok: true }>) => planEdit(d.mode === "locked" ? { dir: d.dir, tension: d.tension } : { [d.side]: { turn: d.turn, scale: d.scale } });
  // The key names the mode and every field written, so a locked and an unlocked drag never share a cached plan.
  const snapKey = (d: Snapped) => (!d.ok ? `refused:${d.error}` : d.mode === "locked" ? `locked|${d.dir}|${d.tension}` : `unlocked|${d.side}|${d.turn}|${d.scale}`);
  const livePlan = useRef<{ key: string; result: ReturnType<typeof planSnapped> } | null>(null);
  // Release reuses the preview when it landed on the same snapped result, so it does not inspect the same text twice.
  const planDrag = (g: HandleDrag): { ok: true; source: string; ins: Inspected } | { ok: false; errors: string[] } => {
    const dragged = snapDrag(g);
    if (!dragged.ok) return { ok: false, errors: [dragged.error || `Glyph ${glyph}: the handle drag could not be placed; select a knot and drag one of its handles`] };
    const cached = livePlan.current;
    return cached && cached.key === snapKey(dragged) ? cached.result : planSnapped(dragged);
  };
  // While a handle is being dragged the drawing shows what releasing would produce; a refused drag shows the committed drawing.
  // Computed only when the snapped result changes, not on every pointer move.
  const liveSnap = gesture?.kind === "handle" && gesture.moved ? snapDrag(gesture) : null;
  const liveKey = liveSnap ? snapKey(liveSnap) : "";
  const preview = useMemo(() => (liveSnap ? (liveSnap.ok ? planSnapped(liveSnap) : { ok: false as const, errors: [] as string[] }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- liveKey stands for liveSnap; planSnapped reads only these
    [liveKey, history.present, master, active?.instance, active?.index, ins]); // liveKey names the mode and the fields written
  livePlan.current = liveSnap && preview ? { key: liveKey, result: preview } : null;
  // A part's param being typed: the text plans, adds no error and shows in the drawing and the values. Nothing is recorded until it is committed.
  const planParam = (d: Draft): { ok: true; source: string; ins: Inspected | null } | { ok: false; errors: string[] } => {
    const label = `Glyph ${glyph}, instance ${d.instance}, param ${d.param} (${d.text.trim()})`;
    const plan = planParamEdit(history.present, glyph, d.instance, d.param, d.text);
    if (!plan.ok) return { ok: false, errors: plan.errors };
    if (plan.source === history.present) return { ok: true, source: plan.source, ins };
    const checked = checkEdited(plan.source, label);
    return checked.ok ? { ok: true, source: plan.source, ins: checked.ins } : checked;
  };
  // Use default: take the param's entry out of the glyph's `with`, through the same refusal as a typed edit; recorded at once.
  const useDefault = (instance: string, param: string) => {
    const label = `Glyph ${glyph}, instance ${instance}, param ${param} (use default)`;
    const plan = planParamRemove(history.present, glyph, instance, param);
    if (!plan.ok) { setErrors(plan.errors); return; }
    if (plan.source === history.present) return;
    const checked = checkEdited(plan.source, label);
    if (!checked.ok) { setErrors(checked.errors); return; }
    setDraft(null);
    apply(plan.source);
  };
  const paramPreview = useMemo(() => (draft ? planParam(draft) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- planParam reads only these
    [draft, history.present, master, ins, inspectSource]);
  const commitParam = (instance: string, param: string) => {
    if (!draft || draft.instance !== instance || draft.param !== param) return;
    const planned = paramPreview ?? planParam(draft);
    if (!planned.ok) { setErrors(planned.errors); return; }
    setDraft(null);
    if (planned.source !== history.present) apply(planned.source);
  };
  const vIns = preview?.ok ? preview.ins : paramPreview?.ok && paramPreview.ins ? paramPreview.ins : ins;
  const vStrokes = (vIns?.instances ?? []).filter((x) => x.kind === "stroke");
  const vInst = active ? vStrokes.find((x) => x.id === active.instance) : undefined;
  const vKnot = active && vInst ? vInst.knots[active.index] : undefined;
  const vShown = (vIns?.instances ?? []).filter((x) => !hidden.has(x.id));
  const vShownStrokes = vShown.filter((x) => x.kind === "stroke");
  const colorOf = (id: string) => colors.parts[(ins?.instances ?? []).findIndex((i) => i.id === id)]!;

  const toFont = (svg: SVGSVGElement, clientX: number, clientY: number): Pt => {
    const r = svg.getBoundingClientRect(), [vx, vy, vw, vh] = (svg.getAttribute("viewBox") ?? "0 0 1 1").split(/\s+/).map(Number) as [number, number, number, number];
    return [vx + ((clientX - r.left) / r.width) * vw, -(vy + ((clientY - r.top) / r.height) * vh)];
  };
  const apply = (text: string) => { setHistory((h) => record(h, text)); setErrors([]); };
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const g = gestureRef.current;
    if (!g) return;
    const [x, y] = toFont(e.currentTarget, e.clientX, e.clientY);
    if (g.kind === "handle") setG({ ...g, x, y, moved: true });
  };
  const onUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const g = gestureRef.current;
    setG(null);
    if (!g || g.moved === false && g.kind === "handle") return;
    if (g.kind === "knot") {
      if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < CLICK_SLOP_PX) setActive((a) => (a && a.instance === g.instance && a.index === g.index ? null : { instance: g.instance, index: g.index }));
      return;
    }
    if (!ins || !active || !activeInst || !activeKnot) return;
    const [rx, ry] = toFont(e.currentTarget, e.clientX, e.clientY); // the release position decides
    const planned = planDrag({ ...g, x: rx, y: ry });
    if (!planned.ok) { setErrors(planned.errors); return; }
    apply(planned.source);
  };
  // Make smooth: delete the knot's in and out, through the same refusal chain as a drag.
  const makeSmooth = () => {
    const planned = planEdit({ smooth: true });
    if (!planned.ok) { setErrors(planned.errors); return; }
    if (planned.source !== history.present) apply(planned.source);
  };
  const doSave = async () => {
    const text = history.present;
    const r = await save(text);
    if (r.ok) { setHistory((h) => (h.present === text ? markSaved(h) : h)); setErrors([]); } else setErrors(r.errors);
  };
  const doUndo = () => { setHistory(undo); setDraft(null); setErrors([]); };
  const doRedo = () => { setHistory(redo); setDraft(null); setErrors([]); };
  const onKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === "z" && !e.shiftKey) { e.preventDefault(); doUndo(); } else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); doRedo(); }
  };
  // Shortcuts listen on the document: after a mouse drag the focus is on the page body, where a handler on this screen's root never sees keys.
  const keyRef = useRef(onKey);
  keyRef.current = onKey;
  useEffect(() => { const h = (e: KeyboardEvent) => keyRef.current(e); document.addEventListener("keydown", h); return () => document.removeEventListener("keydown", h); }, []);
  // The app guards every other way out of this screen, so it needs to know whether there is something to lose.
  const reportDirty = useRef(onDirtyChange);
  reportDirty.current = onDirtyChange;
  useEffect(() => { reportDirty.current?.(dirty); }, [dirty]);
  useEffect(() => () => reportDirty.current?.(false), []);
  const back = () => { if (dirty) setConfirmLeave(true); else onClose(); };

  const box = ins ? glyphBox(ins) : { x: 0, y: 0, w: 1, h: 1 };
  const vp = useDrawingView(box);
  const panel = useSidePanel(store, workspace);
  const { px } = vp;
  const handleAt = (side: "in" | "out"): Pt | undefined => {
    const h = side === "in" ? vKnot?.handleIn : vKnot?.handleOut;
    return h;
  };

  return (
    // Raw wrapper: toolcrib layout components take no event handlers, and the undo/redo keys must reach the whole editor.
    // The page is a raw column that fills the height it is given, so the drawing can (toolcrib has no such surface).
    <div style={pageStyle}>
      <PageHeading icon={PencilRuler}>Edit glyph {glyph} ({font})</PageHeading>
      {/* Toolbar.Left never wraps, so the left side is a wrapping HStack: on a narrow window its buttons drop to a second line while the view controls on the right keep their place. */}
      <Toolbar aria-label="Editor">
        <HStack gap="sm" align="center" wrap>
          <Button variant="outline" size="sm" leadingIcon={<ArrowLeft aria-hidden size={14} />} onClick={back}>Back to glyph</Button>
          <UIGroup>
            <Button variant="outline" size="sm" leadingIcon={<Undo2 aria-hidden size={14} />} disabled={!canUndo(history)} onClick={doUndo}>Undo</Button>
            <Button variant="outline" size="sm" leadingIcon={<Redo2 aria-hidden size={14} />} disabled={!canRedo(history)} onClick={doRedo}>Redo</Button>
          </UIGroup>
          <Button size="sm" leadingIcon={<Save aria-hidden size={14} />} disabled={!dirty} onClick={doSave}>Save</Button>
          <Text as="span" size="sm" tone="secondary" data-testid="edit-status">{dirty ? "Unsaved changes" : "Saved"}</Text>
          {masters.length > 1 && (
            <ToggleGroup aria-label="Master" type="single" value={master} onChange={(v) => { const n = Array.isArray(v) ? v[0] : v; if (n) setMaster(n); }} options={masters.map((m) => ({ value: m, label: m }))} />
          )}
        </HStack>
        <Toolbar.Right>
          <ZoomControls vp={vp} />
          <PanelToggle panel={panel} />
        </Toolbar.Right>
      </Toolbar>
      {confirmLeave && (
        <Alert subtheme="warning">
          <Alert.Description>
            <VStack gap="sm">
              <Text as="span">You have unsaved changes.</Text>
              <HStack gap="sm">
                <Button size="sm" variant="outline" onClick={onClose}>Discard changes</Button>
                <Button size="sm" variant="outline" onClick={() => setConfirmLeave(false)}>Keep editing</Button>
              </HStack>
            </VStack>
          </Alert.Description>
        </Alert>
      )}
      {errors.length > 0 && <Alert subtheme="error"><Alert.Description>{errors.map((m) => <div key={m}>{m}</div>)}</Alert.Description></Alert>}
      {layers.diagnostics && (vIns?.diagnostics ?? []).some((d) => d.severity === "error") && <Alert subtheme="error"><Alert.Description>This glyph has errors; the drawing shows what could be built.</Alert.Description></Alert>}
      <DrawingRow drawing={
      <div data-testid="edit-canvas" ref={vp.areaRef} style={areaStyle}>
        <svg role="img" aria-label={`${glyph} ${master}`} viewBox={vp.viewBox} width="100%" height="100%" {...vp.svgProps}
          style={{ touchAction: "none", userSelect: "none", cursor: vp.cursor }} /* raw svg: no touch scroll or text selection may start inside the drawing */
          onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setG(null)} onPointerDown={(e) => { if (e.target === e.currentTarget) swallowClick.current = false; }}
          onClick={(e) => { if (swallowClick.current) { swallowClick.current = false; return; } if (e.target === e.currentTarget) setActive(null); }}>
          <g transform="scale(1,-1)">
            {layers.guides && vIns && <GuideLines ins={vIns} box={box} colors={colors} />}
            {layers.outline && <g data-layer="outline">{vShown.flatMap((i) => i.outline.map((c) => <path key={c.id} data-part={i.id} d={contourPath(c)} fill={colorOf(i.id).fill} stroke={colorOf(i.id).stroke} strokeWidth={2} vectorEffect="non-scaling-stroke" />))}</g>}
            {layers.skeleton && <g data-layer="skeleton">{vShownStrokes.map((i) => <path key={i.id} data-part={i.id} d={centreLinePath(i)} fill="none" stroke={colorOf(i.id).stroke} strokeWidth={2} vectorEffect="non-scaling-stroke" />)}</g>}
            {layers.ports && <g data-layer="ports">{vShown.flatMap((i) => i.ports.map((p) => <circle key={`${i.id}.${p.name}`} data-part={i.id} cx={p.at[0]} cy={p.at[1]} r={px(14)} fill="none" stroke={colors.ports} strokeDasharray="6 4" strokeWidth={3} vectorEffect="non-scaling-stroke" />))}</g>}
            {vKnot && (["in", "out"] as const).map((side) => {
              const h = handleAt(side);
              return h && <line key={side} x1={vKnot.at[0]} y1={vKnot.at[1]} x2={h[0]} y2={h[1]} stroke={colors.handles} strokeWidth={2} vectorEffect="non-scaling-stroke" />;
            })}
            {vShownStrokes.flatMap((i) => i.knots.map((k, n) => {
              const on = active?.instance === i.id && active.index === n && vKnot !== undefined;
              return (
                <circle key={`${i.id}.${n}`} data-testid={`edit-knot-${i.id}-${n}`} data-active={on ? "true" : "false"} data-corner={k.in !== undefined || k.out !== undefined ? "true" : "false"} cx={k.at[0]} cy={k.at[1]} r={px(on ? 18 : 14)}
                  fill={on ? colors.locked : colorOf(i.id).stroke} stroke={on ? colorOf(i.id).stroke : undefined} strokeWidth={on ? px(3) : undefined} style={{ cursor: "pointer" }}
                  onPointerDown={(e) => { e.preventDefault(); e.currentTarget.ownerSVGElement?.setPointerCapture?.(e.pointerId); swallowClick.current = true; /* pointer capture sends the click to the svg */ setG({ kind: "knot", instance: i.id, index: n, moved: false, sx: e.clientX, sy: e.clientY }); }} />
              );
            }))}
            {vKnot && (["in", "out"] as const).map((side) => {
              const h = handleAt(side);
              const rest = side === "in" ? vKnot.handleIn : vKnot.handleOut;
              return h && rest && (
                <circle key={side} data-testid={`edit-handle-${side}`} cx={h[0]} cy={h[1]} r={px(14)} fill={colors.handles} style={{ cursor: "grab" }}
                  onPointerDown={(e) => { e.preventDefault(); e.currentTarget.ownerSVGElement?.setPointerCapture?.(e.pointerId); swallowClick.current = true; setG({ kind: "handle", side, from: rest, x: rest[0], y: rest[1], moved: false }); }} />
              );
            })}
            {layers.labels && (
              <g data-layer="labels">
                {vShownStrokes.flatMap((i) => i.knots.map((k, n) => (
                  <text key={`${i.id}.${n}`} data-testid={`label-${i.id}-${n}`} data-part={i.id} transform={`translate(${k.at[0] + px(18)},${k.at[1] + px(18)}) scale(1,-1)`} fontSize={px(40)} fontWeight="bold" fill={colors.labels.knot} {...HALO} pointerEvents="none">{k.name ?? n}</text>
                )))}
                {layers.ports && vShown.flatMap((i) => portGroups(i.ports).map((g) => (
                  <text key={`${i.id}.p.${g.key}`} data-part={i.id} transform={`translate(${g.at[0] - px(16)},${g.at[1] - px(44)}) scale(1,-1)`} textAnchor="end" fontSize={px(40)} fontWeight="bold" fontStyle="italic" fill={colors.labels.port} {...HALO} pointerEvents="none">
                    {g.names.map((name, n) => <tspan key={name} x="0" dy={n === 0 ? undefined : "1.1em"} data-testid={`label-port-${i.id}-${name}`}>{name}</tspan>)}
                  </text>
                )))}
              </g>
            )}
          </g>
        </svg>
      </div>
      } panel={panel.open ? <SidePanel><VStack gap="md">
      <VStack gap="xs" data-testid="edit-panel">
        <div data-testid="edit-angle-step">
          <ToggleGroup aria-label="Angle step" type="single" value={String(angleStep)} onChange={(v) => { const n = Number(Array.isArray(v) ? v[0] : v); if (ANGLE_STEPS.some((a) => a === n)) setAngleStep(n); }} options={ANGLE_STEPS.map((a) => ({ value: String(a), label: String(a) }))} />
        </div>
        <HStack gap="md" align="center" wrap>
          <Switch label="Unlock tangents" checked={unlocked} disabled={!activeKnot || atEnd} onChange={setUnlock} data-testid="edit-unlock" />
          <Button size="sm" variant="outline" disabled={!activeKnot || (activeKnot.in === undefined && activeKnot.out === undefined)} onClick={makeSmooth} data-testid="edit-make-smooth">Make smooth</Button>
        </HStack>
        {vKnot && active ? (
          <VStack gap="xs" data-testid="edit-panel-knot">
            <Text as="p" weight="bold">{active.instance} / {vKnot.name ?? active.index}</Text>
            <Text as="p" size="sm" mono>dir {vKnot.dir.toFixed(2)}</Text>
            <Text as="p" size="sm" mono>{`tension ${(vKnot.tension ?? vInst?.tension ?? 0).toFixed(3)} `}</Text>
            {/* Each line ends in a space so the screen's text reads as separate words. */}
            {(["in", "out"] as const).map((side) => { const s = vKnot[side]; return s && <Text key={side} as="p" size="sm" mono>{`${side} turn ${(s.turn ?? 0).toFixed(2)} scale ${(s.scale ?? 1).toFixed(3)} `}</Text>; })}
            <Text as="p" size="sm" mono>step {angleStep}</Text>
            <Text as="p" size="sm" mono>step {TENSION_STEP}</Text>
            {liveSnap?.ok && liveSnap.capped && <Text as="p" size="sm" tone="secondary" data-testid="edit-capped">Handle at its longest: the segment length</Text>}
            <Text as="p" size="sm" tone="secondary">{unlocked ? "Drag a handle to turn this side and scale its length. Drags snap to the step." : "Drag a handle to rotate it and scale its length. Drags snap to the step."}</Text>
          </VStack>
        ) : <Text as="p" size="sm" tone="secondary">Select a knot to edit its handles.</Text>}
      </VStack>
      <Accordion type="multiple" defaultValue={["layers", "parts"]} items={[
        { value: "layers", title: <HStack gap="sm" align="center"><Layers aria-hidden size={18} /><Text as="span" weight="bold">Layers</Text></HStack>, content: (
          <VStack gap="md" data-testid="edit-layers">
            <HStack gap="md" wrap>
              {EDIT_LAYERS.map((l) => <Switch key={l.id} label={l.label} checked={layers[l.id]} onChange={(on) => toggleLayer(l.id, on)} />)}
            </HStack>
            {layers.guides && vIns && <GuideLegend ins={vIns} colors={colors} />}
          </VStack>
        ) },
        { value: "parts", title: <HStack gap="sm" align="center"><ListChecks aria-hidden size={18} /><Text as="span" weight="bold">Parts</Text></HStack>, content: (
          <VStack gap="sm" data-testid="parts-list">
            {(ins?.instances ?? []).map((i) => (
              <VStack key={i.id} gap="xs">
                <HStack gap="md" align="center" data-testid={`part-row-${i.id}`}>
                  {/* toolcrib has no colour swatch; a themed-size box with the part's wheel colour. */}
                  <span data-testid={`part-swatch-${i.id}`} data-color={colorOf(i.id).stroke} style={{ display: "inline-block", width: "0.75rem", height: "0.75rem", borderRadius: "var(--ai-radius-sm)", background: colorOf(i.id).stroke }} />
                  <Checkbox label={`Show ${i.id}`} checked={!hidden.has(i.id)} onChange={(on) => showPart(i.id, on)} />
                </HStack>
                {(i.paramRows ?? []).map((r) => { // `?? []`: an inspection from an older caller or a test double may lack the rows
                  const shown = vIns?.instances.find((x) => x.id === i.id)?.paramRows?.find((x) => x.name === r.name) ?? r;
                  const mine = draft?.instance === i.id && draft.param === r.name;
                  return (
                    <VStack key={r.name} gap="xs" data-testid={`param-row-${i.id}-${r.name}`} data-default={r.given ? "false" : "true"}>
                      <HStack gap="sm" align="center" justify="between" wrap>
                        <Text as="span" size="sm" weight="bold">{r.name}</Text>
                        <HStack gap="sm" align="center">
                          {!r.given && <Text as="span" size="sm" tone="secondary">default</Text>}
                          {r.given && <Tooltip content="Use default"><Button size="sm" variant="ghost" aria-label={`Use default for ${i.id} ${r.name}`} icon={<RotateCcw aria-hidden size={14} />} onClick={() => useDefault(i.id, r.name)} /></Tooltip>}
                          <Text as="span" size="sm" mono data-testid={`param-value-${i.id}-${r.name}`}>{shown.value.toFixed(2)}</Text>
                        </HStack>
                      </HStack>
                      <Input size="sm" font="mono" aria-label={`${i.id} ${r.name}`} value={mine ? draft.text : r.expr}
                        onChange={(e) => setDraft({ instance: i.id, param: r.name, text: e.target.value })}
                        onBlur={() => commitParam(i.id, r.name)}
                        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commitParam(i.id, r.name); } else if (e.key === "Escape") { e.preventDefault(); setDraft(null); } }} />
                    </VStack>
                  );
                })}
              </VStack>
            ))}
          </VStack>
        ) },
      ]} />
      </VStack></SidePanel> : null} />
    </div>
  );
}
