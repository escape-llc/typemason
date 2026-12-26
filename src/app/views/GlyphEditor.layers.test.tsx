import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { parse } from "yaml";
import { ToolcribProvider } from "#toolcrib";
import { GlyphEditor } from "./GlyphEditor.tsx";
import { GlyphView } from "./GlyphView.tsx";
import { glyphColors, layersKey, parseLayers } from "./glyphview.ts";

/*
 * Contract: issue #122 "Contract: edit screen gets the view page's guides and visibility controls". Written without reading the implementation.
 * Hooks asserted (all named in the contract or taken from the view page's own tests):
 *  - GlyphEditor props `workspace: string`, `storage?` (get/set Store). Same stored settings as the view: layersKey(workspace), parseLayers.
 *  - Accordion "Layers" (data-testid edit-layers) holds switches Outline, Skeleton, Labels, Ports, Guides, Diagnostics; no Knots or Handles switch.
 *  - Defaults: Outline, Skeleton, Labels, Guides, Diagnostics on; Ports off.
 *  - Canvas: g[data-layer=outline|skeleton|guides|ports], label-<inst>-<n> knot labels, label-port-<inst>-<name> port labels,
 *    guide-legend with [data-guide-swatch][data-color], line[data-guide] with stroke = glyphColors(P).guides[id].
 *  - Accordion "Parts" (data-testid parts-list), rows part-row-<id>, swatch part-swatch-<id> (data-color = part stroke), checkbox "Show <id>".
 *  - Hiding a part removes its outline, skeleton, knots, labels, ports; clears the active knot if it was there; not stored; not dirty; no undo.
 * Assumption (flagged): writing a setting stores the whole parseLayers() map, so settings the editor has no switch for (knots, handles) survive.
 */
afterEach(cleanup);

beforeAll(() => {
  if (!("PointerEvent" in window)) {
    class PE extends MouseEvent { pointerId: number; constructor(t: string, i: PointerEventInit = {}) { super(t, i); this.pointerId = i.pointerId ?? 1; } }
    (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
  }
});

type Props = Parameters<typeof GlyphEditor>[0];
type Inspected = NonNullable<ReturnType<Props["inspectSource"]>>;
type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };

const SRC = `apiVersion: typemason/v1alpha1
kind: Glyph
metadata: { name: C }
spec:
  use:
    - id: s1
      part: spline
      with:
        knots:
          - { name: a, at: [0, 0], dir: 0, width: 10, tension: 0.5 }
          - { name: b, at: [100, 40], dir: 0, width: 10, tension: 0.5 }
    - id: s2
      part: spline
      with:
        knots:
          - { name: c, at: [50, 60], dir: 0, width: 10, tension: 0.5 }
          - { name: d, at: [150, 90], dir: 0, width: 10, tension: 0.5 }
  spacing: { left: round, right: open }
`;
const SCOPE = { x_height: 500, cap_height: 700, ascender: 730, descender: -210 };
const PORTS: Record<string, { name: string; at: [number, number] }[]> = { s1: [{ name: "p1", at: [0, 0] }], s2: [{ name: "q1", at: [150, 90] }] };
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
const ERR = "glyph C: this glyph is broken";

type Knot = { name?: string; at: [number, number]; dir: number; tension: number };
function fake(text: string, withError = false): Inspected {
  const doc = parse(text) as { spec: { use: { id: string; with: { knots: Knot[] } }[] } };
  const instances = doc.spec.use.map((u) => {
    const ks = u.with.knots;
    const knots = ks.map((k, i) => {
      const len = 60 * k.tension, r = (k.dir * Math.PI) / 180, dx = len * Math.cos(r), dy = len * Math.sin(r);
      return { ...(k.name ? { name: k.name } : {}), at: k.at, dir: k.dir, width: 10, tension: k.tension,
        ...(i > 0 ? { handleIn: [k.at[0] - dx, k.at[1] - dy] } : {}), ...(i < ks.length - 1 ? { handleOut: [k.at[0] + dx, k.at[1] + dy] } : {}) };
    });
    return { id: u.id, part: "spline", kind: "stroke", closed: false, params: {}, tension: 0.5, knots, ports: PORTS[u.id] ?? [], outline: [sq(`${u.id}.0`)], bbox: bb, pointCount: 6, segmentTypes: [["line"]] };
  });
  const diagnostics = withError ? [{ severity: "error", message: ERR, doc: "Glyph/C", path: "", text: "", span: undefined }] : [];
  return { instances, trims: [], attaches: [], diagnostics, bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {}, scope: SCOPE } as unknown as Inspected;
}

function memStore(seed?: Record<string, unknown>) {
  const map = new Map<string, string>();
  if (seed) map.set(layersKey("W"), JSON.stringify(seed));
  const store: Store = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); } };
  return { store, map, stored: () => map.get(layersKey("W")) };
}

function setup(o: { seed?: Record<string, unknown>; store?: Store; withError?: boolean } = {}) {
  const m = memStore(o.seed);
  const store = o.store ?? m.store;
  const inspectSource = vi.fn((t: string) => fake(t, o.withError));
  const save = vi.fn(async () => ({ ok: true as const }));
  render(
    <ToolcribProvider>
      <GlyphEditor font="arcs" glyph="C" masters={["regular"]} source={SRC} inspectSource={inspectSource} save={save} onClose={() => {}} workspace="W" storage={store} />
    </ToolcribProvider>,
  );
  return { ...m, store, inspectSource, svg: screen.getByRole("img", { name: "C regular" }) };
}

const sw = (name: string) => screen.getByRole("switch", { name });
const isOn = (name: string) => sw(name).getAttribute("aria-checked") === "true";
const layer = (svg: Element, id: string) => svg.querySelector(`g[data-layer="${id}"]`);
const alerts = () => screen.queryAllByRole("alert").filter((a) => !a.hasAttribute("data-ai-testid"));
const knotDot = (inst: string, n: number) => screen.queryByTestId(`edit-knot-${inst}-${n}`);
const status = () => screen.getByTestId("edit-status").textContent;
const undoOff = () => (screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled;
const strokes = (svg: Element, part: string) => Array.from(svg.querySelectorAll(`path[data-part="${part}"]`)).map((p) => p.getAttribute("stroke"));
const C = glyphColors(2);

describe("Layers section", () => {
  it("is an open accordion section 'Layers' (edit-layers) with the six switches, and no Knots or Handles switch", () => {
    setup();
    const sec = screen.getByTestId("edit-layers");
    expect(sec).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Layers/ }).getAttribute("aria-expanded")).toBe("true");
    for (const n of ["Outline", "Skeleton", "Labels", "Ports", "Guides", "Diagnostics"]) expect(within(sec).getByRole("switch", { name: n })).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Knots" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Handles" })).toBeNull();
  });

  it("defaults match the view page: Outline, Skeleton, Labels, Guides, Diagnostics on; Ports off", () => {
    setup();
    for (const n of ["Outline", "Skeleton", "Labels", "Guides", "Diagnostics"]) expect(isOn(n), n).toBe(true);
    expect(isOn("Ports")).toBe(false);
  });

  it("the Layers section collapses and expands", async () => {
    setup();
    const h = screen.getByRole("button", { name: /^Layers/ });
    fireEvent.click(h);
    expect(h.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(h);
    expect(h.getAttribute("aria-expanded")).toBe("true");
  });

  it("knots are always drawn and the active knot's handles are always shown, with no switch", () => {
    setup();
    for (const [i, n] of [["s1", 0], ["s1", 1], ["s2", 0], ["s2", 1]] as const) expect(knotDot(i, n)).toBeTruthy();
    expect(layer(screen.getByRole("img", { name: "C regular" }), "handles")).toBeNull();
  });
});

describe("layer effects on the canvas", () => {
  it("Outline off removes the outline group (the knots stay); on restores it", () => {
    const { svg } = setup();
    expect(layer(svg, "outline")).not.toBeNull();
    fireEvent.click(sw("Outline"));
    expect(layer(svg, "outline")).toBeNull();
    expect(knotDot("s1", 0)).toBeTruthy();
    fireEvent.click(sw("Outline"));
    expect(layer(svg, "outline")).not.toBeNull();
  });

  it("Skeleton off removes the skeleton group", () => {
    const { svg } = setup();
    expect(layer(svg, "skeleton")).not.toBeNull();
    fireEvent.click(sw("Skeleton"));
    expect(layer(svg, "skeleton")).toBeNull();
  });

  it("Labels draws knot name labels label-<inst>-<n>; off removes them", () => {
    setup();
    for (const [i, n] of [["s1", 0], ["s1", 1], ["s2", 0], ["s2", 1]] as const) expect(screen.queryByTestId(`label-${i}-${n}`), `${i}-${n}`).toBeTruthy();
    fireEvent.click(sw("Labels"));
    expect(screen.queryByTestId("label-s1-0")).toBeNull();
  });

  it("Ports on draws dashed port circles in g[data-layer=ports] and, with Labels on, port labels", () => {
    const { svg } = setup();
    expect(layer(svg, "ports")).toBeNull();
    fireEvent.click(sw("Ports"));
    const g = layer(svg, "ports")!;
    expect(g).not.toBeNull();
    expect(g.querySelectorAll("circle").length).toBe(2);
    expect(screen.getByTestId("label-port-s1-p1")).toBeTruthy();
    expect(screen.getByTestId("label-port-s2-q1")).toBeTruthy();
    fireEvent.click(sw("Labels"));
    expect(screen.queryByTestId("label-port-s1-p1")).toBeNull();
    expect(layer(svg, "ports")).not.toBeNull();
  });

  it("Guides on draws the eight guide lines in the view's wheel colours and the legend; off removes both", () => {
    const { svg } = setup();
    const g = layer(svg, "guides")!;
    expect(g).not.toBeNull();
    for (const id of ["baseline", "left", "advance", "right", "xheight", "cap", "ascender", "descender"] as const) {
      const l = g.querySelector(`line[data-guide="${id}"]`);
      expect(l, id).not.toBeNull();
      expect(l!.getAttribute("stroke"), id).toBe(C.guides[id]);
    }
    expect(Number(g.querySelector('line[data-guide="xheight"]')!.getAttribute("y1"))).toBe(500);
    expect(Number(g.querySelector('line[data-guide="descender"]')!.getAttribute("y1"))).toBe(-210);
    expect(screen.getByTestId("guide-legend")).toBeTruthy();
    fireEvent.click(sw("Guides"));
    expect(layer(svg, "guides")).toBeNull();
    expect(screen.queryByTestId("guide-legend")).toBeNull();
  });

  it("the legend lists the guides in order with their labels, each swatch coloured like its line", () => {
    const { svg } = setup();
    const legend = screen.getByTestId("guide-legend");
    const sws = Array.from(legend.querySelectorAll("[data-guide-swatch]"));
    expect(sws.map((s) => s.getAttribute("data-guide-swatch"))).toEqual(["baseline", "left", "advance", "right", "xheight", "cap", "ascender", "descender"]);
    for (const l of ["Baseline", "Left edge", "Advance", "Right edge", "x-height", "Cap height", "Ascender", "Descender"]) expect(within(legend).getByText(l)).toBeTruthy();
    for (const s of sws) {
      const id = s.getAttribute("data-guide-swatch")!;
      expect(s.getAttribute("data-color"), id).toBe(layer(svg, "guides")!.querySelector(`line[data-guide="${id}"]`)!.getAttribute("stroke"));
    }
    expect(new Set(sws.map((s) => s.getAttribute("data-color"))).size).toBe(8);
  });

  it("Diagnostics on with an error shows the 'This glyph has errors' alert; off hides it", () => {
    setup({ withError: true });
    const text = () => alerts().map((a) => a.textContent).join(" ");
    expect(text()).toContain("This glyph has errors; the drawing shows what could be built.");
    fireEvent.click(sw("Diagnostics"));
    expect(text()).not.toContain("This glyph has errors");
  });

  it("with no error there is no such alert", () => {
    setup();
    expect(alerts().map((a) => a.textContent).join(" ")).not.toContain("This glyph has errors");
  });
});

describe("shared persistence with the view page", () => {
  it("toggling a layer writes the stored settings under layersKey(workspace)", () => {
    const s = setup();
    expect(s.stored()).toBeUndefined();
    fireEvent.click(sw("Guides"));
    expect(parseLayers(s.stored()!).guides).toBe(false);
    fireEvent.click(sw("Ports"));
    const v = parseLayers(s.stored()!);
    expect(v.ports).toBe(true);
    expect(v.guides).toBe(false);
  });

  it("pre-seeded settings are honoured: guides off, ports on, outline off", () => {
    const { svg } = setup({ seed: { guides: false, ports: true, outline: false } });
    expect(isOn("Guides")).toBe(false);
    expect(isOn("Ports")).toBe(true);
    expect(isOn("Outline")).toBe(false);
    expect(layer(svg, "guides")).toBeNull();
    expect(layer(svg, "ports")).not.toBeNull();
    expect(layer(svg, "outline")).toBeNull();
  });

  it("settings the editor has no switch for survive a write (knots off, handles on stay as stored)", () => {
    const s = setup({ seed: { knots: false, handles: true } });
    fireEvent.click(sw("Guides"));
    const v = parseLayers(s.stored()!);
    expect(v.knots).toBe(false);
    expect(v.handles).toBe(true);
    expect(v.guides).toBe(false);
  });

  it("a different workspace's settings are not read", () => {
    const m = memStore();
    m.store.setItem(layersKey("OTHER"), JSON.stringify({ guides: false }));
    setup({ store: m.store });
    expect(isOn("Guides")).toBe(true);
  });

  const viewIns = () => fake(SRC);
  const showView = (store: Store) => render(
    <ToolcribProvider>
      <GlyphView font="arcs" glyph="C" masters={["regular"]} inspect={viewIns} workspace="W" storage={store} />
    </ToolcribProvider>,
  );

  it("round trip: a layer toggled on the view page is set in the editor", () => {
    const m = memStore();
    showView(m.store);
    fireEvent.click(screen.getByRole("switch", { name: "Guides" }));
    fireEvent.click(screen.getByRole("switch", { name: "Ports" }));
    cleanup();
    setup({ store: m.store });
    expect(isOn("Guides")).toBe(false);
    expect(isOn("Ports")).toBe(true);
  });

  it("round trip: a layer toggled in the editor is set on the view page", () => {
    const m = memStore();
    setup({ store: m.store });
    fireEvent.click(sw("Skeleton"));
    fireEvent.click(sw("Labels"));
    cleanup();
    showView(m.store);
    expect(screen.getByRole("switch", { name: "Skeleton" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("switch", { name: "Labels" }).getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("switch", { name: "Outline" }).getAttribute("aria-checked")).toBe("true");
  });
});

describe("Parts section", () => {
  it("is an open accordion 'Parts' (parts-list) with a row, a swatch and a 'Show <id>' checkbox per instance, in order", () => {
    setup();
    const list = screen.getByTestId("parts-list");
    expect(screen.getByRole("button", { name: /^Parts/ }).getAttribute("aria-expanded")).toBe("true");
    const rows = Array.from(list.querySelectorAll('[data-testid^="part-row-"]')).map((r) => r.getAttribute("data-testid"));
    expect(rows).toEqual(["part-row-s1", "part-row-s2"]);
    for (const id of ["s1", "s2"]) {
      expect(screen.getByTestId(`part-swatch-${id}`)).toBeTruthy();
      expect((screen.getByRole("checkbox", { name: `Show ${id}` }) as HTMLElement).getAttribute("aria-checked") ?? "true").toBe("true");
    }
  });

  it("each swatch has the part's colour on the canvas: outline, skeleton and knot dot all use it; the two parts differ", () => {
    const { svg } = setup();
    const c1 = screen.getByTestId("part-swatch-s1").getAttribute("data-color")!;
    const c2 = screen.getByTestId("part-swatch-s2").getAttribute("data-color")!;
    expect(c1).not.toBe(c2);
    expect(strokes(svg, "s1").length).toBeGreaterThan(0);
    expect(strokes(svg, "s1").every((s) => s === c1)).toBe(true);
    expect(strokes(svg, "s2").every((s) => s === c2)).toBe(true);
    expect(knotDot("s1", 0)!.getAttribute("fill")).toBe(c1);
    expect(knotDot("s2", 1)!.getAttribute("fill")).toBe(c2);
    expect([c1, c2]).toEqual([C.parts[0]!.stroke, C.parts[1]!.stroke]);
  });

  it("hiding a part removes its outline, skeleton, knots, labels and ports; the other part is untouched", () => {
    const { svg } = setup();
    fireEvent.click(sw("Ports"));
    fireEvent.click(screen.getByRole("checkbox", { name: "Show s1" }));
    expect(svg.querySelectorAll('path[data-part="s1"]')).toHaveLength(0);
    expect(svg.querySelector('[data-layer="ports"] [data-part="s1"]')).toBeNull();
    expect(knotDot("s1", 0)).toBeNull();
    expect(knotDot("s1", 1)).toBeNull();
    expect(screen.queryByTestId("label-s1-0")).toBeNull();
    expect(screen.queryByTestId("label-port-s1-p1")).toBeNull();
    expect(svg.querySelectorAll('path[data-part="s2"]').length).toBeGreaterThan(0);
    expect(knotDot("s2", 0)).toBeTruthy();
    expect(screen.getByTestId("label-s2-0")).toBeTruthy();
    expect(screen.getByTestId("label-port-s2-q1")).toBeTruthy();
  });

  it("showing the part again restores everything", () => {
    const { svg } = setup();
    const box = screen.getByRole("checkbox", { name: "Show s1" });
    fireEvent.click(box);
    fireEvent.click(box);
    expect(svg.querySelectorAll('path[data-part="s1"]').length).toBeGreaterThan(0);
    expect(knotDot("s1", 0)).toBeTruthy();
    expect(screen.getByTestId("label-s1-1")).toBeTruthy();
  });

  it("hiding the part that holds the active knot clears the active knot; showing it again does not bring it back", () => {
    const { svg } = setup();
    const k = knotDot("s1", 1)!;
    const at = (n: Element) => ({ clientX: Number(n.getAttribute("cx")), clientY: Number(n.getAttribute("cy")) });
    fireEvent.pointerDown(k, { pointerId: 1, ...at(k) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...at(k) });
    expect(knotDot("s1", 1)!.getAttribute("data-active")).toBe("true");
    expect(screen.getByTestId("edit-panel-knot").textContent).toContain("s1");
    fireEvent.click(screen.getByRole("checkbox", { name: "Show s1" }));
    expect(screen.queryByTestId("edit-panel-knot")).toBeNull();
    expect(screen.getByTestId("edit-panel").textContent).toContain("Select a knot to edit its handles.");
    expect(screen.queryByTestId("edit-handle-out")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show s1" }));
    expect(knotDot("s1", 1)!.getAttribute("data-active")).toBe("false");
  });

  it("hiding a part that does not hold the active knot keeps the active knot", () => {
    const { svg } = setup();
    const k = knotDot("s1", 1)!;
    const at = { clientX: Number(k.getAttribute("cx")), clientY: Number(k.getAttribute("cy")) };
    fireEvent.pointerDown(k, { pointerId: 1, ...at });
    fireEvent.pointerUp(svg, { pointerId: 1, ...at });
    fireEvent.click(screen.getByRole("checkbox", { name: "Show s2" }));
    expect(knotDot("s1", 1)!.getAttribute("data-active")).toBe("true");
  });

  it("part visibility is not stored", () => {
    const s = setup();
    fireEvent.click(screen.getByRole("checkbox", { name: "Show s1" }));
    expect(s.stored() ?? "").not.toContain("s1");
    expect(s.map.size).toBe(0);
  });
});

describe("none of this dirties the document", () => {
  it("toggling every layer and part leaves status Saved, Undo and Save disabled, and the text unedited", () => {
    const s = setup();
    for (const n of ["Outline", "Skeleton", "Labels", "Ports", "Guides", "Diagnostics"]) fireEvent.click(sw(n));
    fireEvent.click(screen.getByRole("checkbox", { name: "Show s1" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Show s2" }));
    expect(status()).toBe("Saved");
    expect(undoOff()).toBe(true);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(s.inspectSource.mock.calls.every(([t]) => t === SRC)).toBe(true);
  });
});
