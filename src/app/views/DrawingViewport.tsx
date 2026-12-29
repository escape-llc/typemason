"use client";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Maximize2, PanelRightClose, PanelRightOpen, ZoomIn, ZoomOut } from "lucide-react";
import { Button, HStack, Text, Tooltip, UIGroup } from "#toolcrib";
import { fitView, panBy, resizeView, zoomAt, zoomLevel, type View } from "./zoom.ts";

/*
 * The drawing viewport shared by the glyph page and the edit screen (laws Z01 to Z06, issue #143): it measures the drawing area,
 * keeps the view (the svg viewBox), and handles wheel, keys and pan. The screens draw into the svg it describes.
 */
type Box = { x: number; y: number; w: number; h: number }; // a glyph box: font units, y up
type Size = { w: number; h: number };

const STEP = 1.25; // one Zoom in / Zoom out button press or key press
const WHEEL_RATE = 0.002; // zoom exponent per wheel pixel
const LINE_PX = 16;

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const isButtonLike = (t: EventTarget | null) => t instanceof HTMLElement && t.closest("button, a, [role='button']") !== null;

export function useDrawingView(box: Box) {
  const areaRef = useRef<HTMLDivElement | null>(null);
  const [area, setArea] = useState<Size>({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(null); // null: still at Fit
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const measured = area.w > 0 && area.h > 0;
  // Before the area is measured (and where there is no layout at all) the view is the plain glyph box.
  const fit: View = measured ? fitView(box, area.w / area.h) : { x: box.x, y: -(box.y + box.h), w: box.w, h: box.h };
  const current = view ?? fit;
  const z = zoomLevel(current, fit);

  // The handlers below are bound once (native listeners), so they read the latest values from here.
  const latest = useRef({ current, fit, area, measured });
  latest.current = { current, fit, area, measured };
  const commit = useCallback((v: View | null) => { latest.current = { ...latest.current, current: v ?? latest.current.fit }; setView(v); }, []);

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const read = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (w === latest.current.area.w && h === latest.current.area.h) return;
      const old = latest.current.area;
      latest.current = { ...latest.current, area: { w, h }, measured: w > 0 && h > 0 };
      setArea({ w, h });
      if (w > 0 && h > 0 && old.w > 0 && old.h > 0) setView((v) => (v ? resizeView(v, old, { w, h }) : v)); // keeps centre and scale
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const zoomBy = useCallback((factor: number, fx = 0.5, fy = 0.5) => {
    const l = latest.current;
    if (l.measured) commit(zoomAt(l.current, factor, fx, fy, l.fit));
  }, [commit]);
  const fitNow = useCallback(() => commit(null), [commit]);

  // Ctrl/Cmd + wheel zooms around the pointer. Native and not passive: React's wheel listener cannot prevent the browser's page zoom.
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const px = e.deltaMode === 1 ? e.deltaY * LINE_PX : e.deltaMode === 2 ? e.deltaY * r.height : e.deltaY;
      zoomBy(Math.exp(-px * WHEEL_RATE), (e.clientX - r.left - el.clientLeft) / el.clientWidth, (e.clientY - r.top - el.clientTop) / el.clientHeight);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  const spaceRef = useRef(false);
  const pan = useRef<{ x: number; y: number } | null>(null);
  const swallowClick = useRef(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (e.key === " " || e.code === "Space") {
        if (isButtonLike(e.target) || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        spaceRef.current = true; setSpace(true);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "0") fitNow();
      else if (e.key === "+" || e.key === "=") zoomBy(STEP);
      else if (e.key === "-") zoomBy(1 / STEP);
    };
    const up = (e: KeyboardEvent) => { if (e.key === " " || e.code === "Space") { spaceRef.current = false; setSpace(false); } };
    const blur = () => { spaceRef.current = false; setSpace(false); };
    document.addEventListener("keydown", down); document.addEventListener("keyup", up); window.addEventListener("blur", blur);
    return () => { document.removeEventListener("keydown", down); document.removeEventListener("keyup", up); window.removeEventListener("blur", blur); };
  }, [fitNow, zoomBy]);

  // Pan handlers run in the capture phase on the svg and stop the event, so a knot or handle under the pointer never sees it.
  const svgProps = {
    onPointerDownCapture: (e: ReactPointerEvent<SVGSVGElement>) => {
      swallowClick.current = false;
      if (!(e.button === 1 || (e.button === 0 && spaceRef.current)) || !latest.current.measured) return;
      e.preventDefault(); e.stopPropagation();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      pan.current = { x: e.clientX, y: e.clientY };
      setPanning(true);
    },
    onPointerMoveCapture: (e: ReactPointerEvent<SVGSVGElement>) => {
      const p = pan.current;
      if (!p) return;
      e.stopPropagation();
      const l = latest.current;
      commit(panBy(l.current, e.clientX - p.x, e.clientY - p.y, l.area.w, l.area.h));
      pan.current = { x: e.clientX, y: e.clientY };
    },
    onPointerUpCapture: (e: ReactPointerEvent<SVGSVGElement>) => { if (!pan.current) return; e.stopPropagation(); pan.current = null; swallowClick.current = true; setPanning(false); },
    onPointerCancelCapture: (e: ReactPointerEvent<SVGSVGElement>) => { if (!pan.current) return; e.stopPropagation(); pan.current = null; setPanning(false); },
    // The click a browser sends after a drag must not select or deselect anything.
    onClickCapture: (e: React.MouseEvent<SVGSVGElement>) => { if (swallowClick.current) { swallowClick.current = false; e.stopPropagation(); } },
  };
  const cursor: CSSProperties["cursor"] = panning ? "grabbing" : space ? "grab" : undefined;

  return {
    areaRef, z, svgProps, cursor, measured,
    viewBox: `${current.x} ${current.y} ${current.w} ${current.h}`,
    /** Divides a Fit-size length so it keeps its size on screen. */
    px: (n: number) => n / z,
    zoomIn: () => zoomBy(STEP), zoomOut: () => zoomBy(1 / STEP), fit: fitNow,
  };
}
export type DrawingView = ReturnType<typeof useDrawingView>;

/**
 * Zoom out / Fit / Zoom in as one group of icon buttons (named by aria-label, with the key in a tooltip), then the read-out,
 * kept together on one line; goes on the right of the top row's Toolbar.
 */
export function ZoomControls({ vp }: { vp: DrawingView }) {
  return (
    <HStack gap="sm" align="center">
      <UIGroup>
        <Tooltip content="Zoom out (-)"><Button variant="outline" size="sm" aria-label="Zoom out" icon={<ZoomOut aria-hidden size={14} />} onClick={vp.zoomOut} /></Tooltip>
        <Tooltip content="Fit (0)"><Button variant="outline" size="sm" aria-label="Fit" icon={<Maximize2 aria-hidden size={14} />} onClick={vp.fit} /></Tooltip>
        <Tooltip content="Zoom in (+)"><Button variant="outline" size="sm" aria-label="Zoom in" icon={<ZoomIn aria-hidden size={14} />} onClick={vp.zoomIn} /></Tooltip>
      </UIGroup>
      <Text as="span" size="sm" tone="secondary" mono data-testid="zoom-level">{`${Math.round(vp.z * 100)}%`}</Text>
    </HStack>
  );
}

type Store = Pick<Storage, "getItem" | "setItem">;
const panelKey = (workspace: string) => `typemason.sidepanel:${workspace}`;

/** Whether the side panel is open; collapsed is remembered per workspace and shared by both screens. */
export function useSidePanel(store: Store, workspace: string) {
  const [open, setOpen] = useState(() => store.getItem(panelKey(workspace)) !== "collapsed");
  const toggle = () => { const next = !open; setOpen(next); store.setItem(panelKey(workspace), next ? "open" : "collapsed"); };
  return { open, toggle };
}

export function PanelToggle({ panel }: { panel: { open: boolean; toggle(): void } }) {
  return (
    <Button variant="outline" size="sm" data-testid="side-panel-toggle" aria-expanded={panel.open}
      leadingIcon={panel.open ? <PanelRightClose aria-hidden size={14} /> : <PanelRightOpen aria-hidden size={14} />} onClick={panel.toggle}>
      {panel.open ? "Hide panel" : "Show panel"}
    </Button>
  );
}

/*
 * The page: a column that fills the height it is given, then the row of drawing area and side panel. toolcrib has no
 * fixed-size or fill-the-window surface, so these are raw boxes with theme variables only.
 */
export const pageStyle: CSSProperties = { display: "flex", flexDirection: "column", gap: "var(--ai-padding-md)", flex: "1 1 auto", minHeight: 0 };

export function DrawingRow({ drawing, panel }: { drawing: ReactNode; panel: ReactNode | null }) {
  return (
    <div style={{ display: "flex", gap: "var(--ai-padding-md)", flex: "1 1 0", minHeight: "24rem", alignItems: "stretch" }}>
      {drawing}
      {panel}
    </div>
  );
}

export function SidePanel({ children }: { children: ReactNode }) {
  return (
    <div data-testid="side-panel" style={{ flex: "0 0 22rem", width: "22rem", minWidth: 0, overflowY: "auto", overflowX: "hidden", boxSizing: "border-box" }}>
      {children}
    </div>
  );
}

export const areaStyle: CSSProperties = { flex: "1 1 0", minWidth: 0, minHeight: "24rem", userSelect: "none", boxSizing: "border-box", background: "var(--ai-bg-surface)", border: "0.0625rem solid var(--ai-border)", borderRadius: "var(--ai-radius-sm)" };

export { type View };
