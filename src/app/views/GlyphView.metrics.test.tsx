import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";
import { glyphColors, layersKey } from "./glyphview.ts";

/*
 * Contract: issue #96 "horizontal metric guides", points 1, 2 and 5. Hooks asserted:
 *  - In g[data-layer="guides"] each metric guide is a horizontal <line data-guide="xheight|cap|ascender|descender"> with y1 = y2 = the scope
 *    value (x_height, cap_height, ascender, descender), stroke = glyphColors(P).guides[id], stroke-width "2", vector-effect non-scaling-stroke.
 *    A token missing from ins.scope gives no line and no legend swatch.
 *  - Legend (data-testid="guide-legend"): swatches [data-guide-swatch="<id>"] with data-color = the guide colour, in the order baseline, left, advance,
 *    right, xheight, cap, ascender, descender, with labels Baseline, Left edge, Advance, Right edge, x-height, Cap height, Ascender, Descender;
 *    only the drawn guides are listed.
 *  - The Guides switch hides every guide line (all eight).
 */
afterEach(cleanup);

type Ins = Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
const make = (scope?: Record<string, number>) => ({
  instances: [{ id: "a", part: "bar", kind: "stroke", closed: false, params: {}, knots: [{ at: [10, 20], dir: 0, width: 5 }], ports: [], outline: [sq("a.0")], bbox: bb, pointCount: 12, segmentTypes: [["line"]] }],
  trims: [], attaches: [], diagnostics: [], bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {}, ...(scope ? { scope } : {}),
}) as unknown as Ins;
const FULL = { x_height: 500, cap_height: 700, ascender: 730, descender: -210 };
const C = glyphColors(1);
const METRICS = [["xheight", "x_height", "x-height"], ["cap", "cap_height", "Cap height"], ["ascender", "ascender", "Ascender"], ["descender", "descender", "Descender"]] as const;

function show(ins: Ins, layers: Record<string, boolean> = {}) {
  const map = new Map<string, string>([[layersKey("W"), JSON.stringify(layers)]]);
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  render(<ToolcribProvider><GlyphView font="arcs" glyph="C" masters={["regular"]} inspect={() => ins} workspace="W" storage={store} /></ToolcribProvider>);
}
const guides = () => screen.getByRole("img", { name: "C regular" }).querySelector('g[data-layer="guides"]');
const line = (id: string) => guides()!.querySelector(`line[data-guide="${id}"]`);
const legend = () => screen.getByTestId("guide-legend");

describe("metric guide lines (points 1 and 2)", () => {
  it("each present metric is a horizontal line at its scope value in its wheel colour", () => {
    show(make(FULL));
    for (const [id, token] of METRICS) {
      const l = line(id)!;
      expect(l, id).not.toBeNull();
      expect(Number(l.getAttribute("y1")), id).toBe(FULL[token]);
      expect(Number(l.getAttribute("y2")), id).toBe(FULL[token]);
      expect(l.getAttribute("x1")).not.toBe(l.getAttribute("x2"));
      expect(l.getAttribute("stroke"), id).toBe(C.guides[id]);
      expect(l.getAttribute("stroke-width")).toBe("1"); // contract point 1 (#96 underlay/overlay): subtle guides, was 2
      expect(l.getAttribute("vector-effect")).toBe("non-scaling-stroke");
    }
  });

  it("the four old guides are still drawn alongside (eight lines in all)", () => {
    show(make(FULL));
    expect(guides()!.querySelectorAll("line[data-guide]")).toHaveLength(8);
    for (const id of ["baseline", "left", "advance", "right"]) expect(line(id), id).not.toBeNull();
  });

  it("a token missing from the scope gives no line and no legend entry", () => {
    show(make({ x_height: 500, cap_height: 700 }));
    expect(line("xheight")).not.toBeNull();
    expect(line("cap")).not.toBeNull();
    expect(line("ascender")).toBeNull();
    expect(line("descender")).toBeNull();
    expect(legend().querySelector('[data-guide-swatch="ascender"]')).toBeNull();
    expect(legend().querySelector('[data-guide-swatch="descender"]')).toBeNull();
    expect(legend().textContent).not.toContain("Ascender");
    expect(legend().textContent).not.toContain("Descender");
  });

  it("with no scope at all only the four old guides are drawn and listed", () => {
    show(make());
    expect(guides()!.querySelectorAll("line[data-guide]")).toHaveLength(4);
    expect(legend().querySelectorAll("[data-guide-swatch]")).toHaveLength(4);
  });

  it("a descender below the baseline sits below the baseline line (lower y in font units)", () => {
    show(make(FULL));
    expect(Number(line("descender")!.getAttribute("y1"))).toBeLessThan(Number(line("baseline")!.getAttribute("y1")));
  });
});

describe("guide legend (point 5)", () => {
  it("lists all eight in order with their labels, swatch colours from the wheel", () => {
    show(make(FULL));
    const sw = Array.from(legend().querySelectorAll("[data-guide-swatch]"));
    expect(sw.map((e) => e.getAttribute("data-guide-swatch"))).toEqual(["baseline", "left", "advance", "right", "xheight", "cap", "ascender", "descender"]);
    for (const e of sw) expect(e.getAttribute("data-color")).toBe((C.guides as Record<string, string>)[e.getAttribute("data-guide-swatch")!]);
    const text = legend().textContent ?? "";
    const labels = ["Baseline", "Left edge", "Advance", "Right edge", "x-height", "Cap height", "Ascender", "Descender"];
    let at = -1;
    for (const l of labels) { const i = text.indexOf(l, at + 1); expect(i, l).toBeGreaterThan(at); at = i; }
  });
});

describe("the Guides switch (point 5)", () => {
  it("hides all eight lines and the legend entries' lines", () => {
    show(make(FULL));
    const sw = (screen.queryAllByRole("switch", { name: "Guides" })[0] ?? screen.getByRole("checkbox", { name: "Guides" })) as HTMLElement;
    fireEvent.click(sw);
    expect(guides()).toBeNull();
    expect(screen.getByRole("img", { name: "C regular" }).querySelectorAll("line[data-guide]")).toHaveLength(0);
  });

  it("a stored guides:false starts with none drawn", () => {
    show(make(FULL), { guides: false });
    expect(guides()).toBeNull();
  });
});
