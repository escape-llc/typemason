import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";
import { glyphColors, layersKey } from "./glyphview.ts";

/*
 * Contract: issue #96 "underlay / overlay hierarchy", points 1, 4 and 5 as the drawing shows them. Hooks asserted (attribute or style):
 *  - guide lines: stroke-width "1", stroke glyphColors(P).guides[id]; legend swatch data-color unchanged.
 *  - knot labels (text[data-testid=label-<inst>-<n>]) and port label texts (the <text> holding the label-port tspans): font-size "40" on both,
 *    font-weight bold, fill labels.knot / labels.port, port italic and knot not italic, and the white halo on both:
 *    stroke "hsl(0, 0%, 100%)", stroke-width "6", paint-order "stroke", stroke-linejoin "round".
 *  - port ring stroke = colours.ports; handles lines/circles = colours.handles.
 */
afterEach(cleanup);

type Ins = Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
const ins = {
  instances: [{ id: "a", part: "bar", kind: "stroke", closed: false, params: {},
    knots: [{ name: "p0", at: [10, 20], dir: 0, width: 5, handleOut: [20, 20] }, { at: [30, 40], dir: 90, width: 5, handleIn: [30, 30] }],
    ports: [{ name: "left", at: [10, 20] }], outline: [sq("a.0")], bbox: bb, pointCount: 12, segmentTypes: [["line"]] }],
  trims: [], attaches: [], diagnostics: [], bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {}, scope: { x_height: 50, cap_height: 90 },
} as unknown as Ins;
const C = glyphColors(1);
function show() {
  const map = new Map<string, string>([[layersKey("W"), JSON.stringify({ ports: true, handles: true })]]);
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  render(<ToolcribProvider><GlyphView font="arcs" glyph="C" masters={["regular"]} inspect={() => ins} workspace="W" storage={store} /></ToolcribProvider>);
}
const svg = () => screen.getByRole("img", { name: "C regular" });
const prop = (e: Element, attr: string) => e.getAttribute(attr) ?? (e as unknown as SVGElement).style.getPropertyValue(attr);
const knotLabel = () => screen.getByTestId("label-a-0");
const portLabel = () => screen.getByTestId("label-port-a-left").closest("text")!;

describe("guides are subtle (point 1)", () => {
  it("every guide line is 1 wide in its soft colour, legend swatches keep the colour", () => {
    show();
    const lines = svg().querySelectorAll('g[data-layer="guides"] line[data-guide]');
    expect(lines.length).toBeGreaterThanOrEqual(6); // four old guides plus x-height and cap
    lines.forEach((l) => {
      expect(l.getAttribute("stroke-width")).toBe("1");
      expect(l.getAttribute("stroke")).toBe((C.guides as Record<string, string>)[l.getAttribute("data-guide")!]);
    });
    for (const [id, c] of Object.entries(C.guides)) { const s = screen.getByTestId("guide-legend").querySelector(`[data-guide-swatch="${id}"]`); if (s) expect(s.getAttribute("data-color")).toBe(c); }
  });
});

describe("overlay colours (points 2 and 4)", () => {
  it("port rings and handles use the bold overlay colours", () => {
    show();
    for (const r of svg().querySelectorAll('g[data-layer="ports"] circle')) expect(r.getAttribute("stroke")).toBe(C.ports);
    for (const l of svg().querySelectorAll('g[data-layer="handles"] line')) expect(l.getAttribute("stroke")).toBe(C.handles);
    for (const d of svg().querySelectorAll('g[data-layer="handles"] circle')) expect(d.getAttribute("fill")).toBe(C.handles);
  });
});

describe("labels (point 5)", () => {
  it("knot labels and port labels are both font-size 40, bold", () => {
    show();
    for (const t of [knotLabel(), portLabel()]) {
      expect(prop(t, "font-size")).toMatch(/^40(px)?$/);
      expect(prop(t, "font-weight")).toMatch(/^(bold|700)$/);
    }
  });

  it("knot label is neutral-dark upright; port label is neutral-mid italic", () => {
    show();
    expect(knotLabel().getAttribute("fill")).toBe("hsl(0, 0%, 8%)");
    expect(portLabel().getAttribute("fill")).toBe("hsl(0, 0%, 30%)");
    expect(prop(portLabel(), "font-style")).toBe("italic");
    expect(prop(knotLabel(), "font-style")).not.toBe("italic");
  });

  it("both carry the white halo: stroke, width 6, paint-order stroke, round joins", () => {
    show();
    for (const t of [knotLabel(), portLabel()]) {
      expect(prop(t, "stroke")).toBe("hsl(0, 0%, 100%)");
      expect(prop(t, "stroke-width")).toBe("6");
      expect(prop(t, "paint-order")).toBe("stroke");
      expect(prop(t, "stroke-linejoin")).toBe("round");
    }
  });

  it("the merged port label keeps its tspan structure and test id", () => {
    show();
    expect(screen.getByTestId("label-port-a-left").tagName.toLowerCase()).toBe("tspan");
    expect(screen.getByTestId("label-port-a-left").textContent).toBe("left");
  });
});
