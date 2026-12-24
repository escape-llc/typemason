import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";
import { glyphColors, layersKey } from "./glyphview.ts";

/*
 * Contract: issue #96 "ports neutral, no overlapping port labels", points 1 to 4. Hooks asserted:
 *  - port ring: circles in g[data-layer="ports"], data-part, stroke var(--ai-text-secondary), r 14, stroke-dasharray "6 4", fill "none",
 *    stroke-width "3" (was 2), vector-effect "non-scaling-stroke". Dimming: effective opacity (the opacity attribute on the ring or an ancestor
 *    up to the layer, default 1) is 1 for the selected part and below 1 for the others.
 *  - port labels in g[data-layer="labels"]: one <text> per group of same-instance ports whose positions agree after rounding to whole
 *    font units; the <text> has data-part, a transform with scale(1,-1), pointer-events none (attribute or style), text-anchor "end",
 *    fill var(--ai-text-secondary), font-style italic (attribute or style). Inside: one <tspan> per port, in the instance's port
 *    order, each data-testid label-port-<instance>-<name>, text = the port name, x="0"; the first has no dy (or 0), the others dy="1.1em".
 *  - ports of different instances never merge. Appear only with Ports and Labels both on; none for hidden parts.
 */
afterEach(cleanup);

type Ins = Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
// a ports in order: p1 (10, 20), p3 (50, 60), p2 (10.3, 19.6). p1 and p2 round to (10, 20) so they share a label; p3 is elsewhere.
// b has q at (10, 20): the same place as a's p1, but another instance, so it does not merge.
const ins = {
  instances: [
    { id: "a", part: "bar", kind: "stroke", closed: false, params: {}, knots: [{ at: [10, 20], dir: 0, width: 5 }], outline: [sq("a.0")], bbox: bb, pointCount: 12, segmentTypes: [["line"]],
      ports: [{ name: "p1", at: [10, 20] }, { name: "p3", at: [50, 60] }, { name: "p2", at: [10.3, 19.6] }] },
    { id: "b", part: "arc", kind: "stroke", closed: false, params: {}, knots: [{ at: [70, 80], dir: 0, width: 5 }], outline: [sq("b.0")], bbox: bb, pointCount: 9, segmentTypes: [["line"]],
      ports: [{ name: "q", at: [10, 20] }] },
  ],
  trims: [], attaches: [], diagnostics: [], bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {},
} as unknown as Ins;
const C = glyphColors(2); // two instances; contract points 3 to 5 (#96 underlay/overlay): ports are a bold wheel colour, labels a neutral palette

function show(layers: Record<string, boolean> = { ports: true }) {
  const map = new Map<string, string>([[layersKey("W"), JSON.stringify(layers)]]);
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  render(<ToolcribProvider><GlyphView font="arcs" glyph="C" masters={["regular"]} inspect={() => ins} workspace="W" storage={store} /></ToolcribProvider>);
}
const svg = () => screen.getByRole("img", { name: "C regular" });
const rings = (part: string) => Array.from(svg().querySelectorAll(`g[data-layer="ports"] circle[data-part="${part}"]`));
const tspan = (inst: string, name: string) => screen.getByTestId(`label-port-${inst}-${name}`);
const textOf = (inst: string, name: string) => tspan(inst, name).closest("text")!;
const style = (e: Element, attr: string, prop: string) => e.getAttribute(attr) ?? (e as unknown as SVGElement).style.getPropertyValue(prop);
const opacityOf = (e: Element, stop: Element) => { let o = 1; for (let n: Element | null = e; n && n !== stop.parentElement; n = n.parentElement) { const v = n.getAttribute("opacity"); if (v !== null) o = Math.min(o, Number(v)); } return o; };

describe("port markers are neutral (points 1)", () => {
  it("each port ring is a neutral dashed ring larger than a knot, no fill", () => {
    show();
    expect(rings("a")).toHaveLength(3);
    expect(rings("b")).toHaveLength(1);
    for (const r of [...rings("a"), ...rings("b")]) {
      expect(r.getAttribute("stroke")).toBe(C.ports);
      expect(r.getAttribute("r")).toBe("14");
      expect(r.getAttribute("stroke-dasharray")).toBe("6 4");
      expect(r.getAttribute("fill")).toBe("none");
      expect(r.getAttribute("stroke-width")).toBe("3");
      expect(r.getAttribute("vector-effect")).toBe("non-scaling-stroke");
    }
    expect(rings("a")[0]!.getAttribute("data-part")).toBe("a");
  });

  it("the ring colour is the wheel colour of slot 10 (bold), shared by no other slot", () => {
    const c = glyphColors(2);
    expect([...Object.values(c.guides), c.handles, c.locked, ...c.parts.map((p) => p.stroke)]).not.toContain(c.ports);
    expect(c.ports).not.toContain("var(");
  });

  it("dimming follows the selected part", () => {
    show();
    fireEvent.click(within(screen.getByTestId("part-row-a")).getByRole("button", { name: "Select a" }));
    const layer = svg().querySelector('g[data-layer="ports"]')!;
    expect(opacityOf(rings("a")[0]!, layer)).toBe(1);
    expect(opacityOf(rings("b")[0]!, layer)).toBeLessThan(1);
  });
});

describe("port labels are neutral and merged (points 2 and 3)", () => {
  it("a port label's text is neutral, italic, upright, ignores the pointer and anchors at its end", () => {
    show();
    const t = textOf("a", "p3");
    expect(t.getAttribute("fill")).toBe(C.labels.port);
    expect(style(t, "font-style", "font-style")).toBe("italic");
    expect(t.getAttribute("transform")).toMatch(/scale\(\s*1\s*,\s*-1\s*\)/);
    expect(style(t, "pointer-events", "pointer-events")).toBe("none");
    expect(style(t, "text-anchor", "text-anchor")).toBe("end");
    expect(t.getAttribute("data-part")).toBe("a");
  });

  it("two ports of one instance at the same rounded position share one text with two tspans in port order", () => {
    show();
    expect(textOf("a", "p1")).toBe(textOf("a", "p2"));
    const spans = Array.from(textOf("a", "p1").querySelectorAll("tspan"));
    expect(spans.map((s) => s.textContent)).toEqual(["p1", "p2"]);
    expect(spans.map((s) => s.getAttribute("data-testid"))).toEqual(["label-port-a-p1", "label-port-a-p2"]);
    spans.forEach((s) => expect(s.getAttribute("x")).toBe("0"));
    expect(["0", null]).toContain(spans[0]!.getAttribute("dy"));
    expect(spans[1]!.getAttribute("dy")).toBe("1.1em");
  });

  it("a port alone at its position still gets one text with one tspan", () => {
    show();
    const t = textOf("a", "p3");
    expect(t.querySelectorAll("tspan")).toHaveLength(1);
    expect(tspan("a", "p3").textContent).toBe("p3");
    expect(tspan("a", "p3").getAttribute("x")).toBe("0");
  });

  it("ports at different positions get separate texts", () => {
    show();
    expect(textOf("a", "p3")).not.toBe(textOf("a", "p1"));
  });

  it("ports of two different instances at the same position do not merge", () => {
    show();
    expect(textOf("b", "q")).not.toBe(textOf("a", "p1"));
    expect(textOf("b", "q").querySelectorAll("tspan")).toHaveLength(1);
    expect(textOf("b", "q").getAttribute("data-part")).toBe("b");
  });

  it("three port texts in all: (a: p1+p2), (a: p3), (b: q)", () => {
    show();
    const texts = new Set(["p1", "p2", "p3"].map((n) => textOf("a", n)).concat(textOf("b", "q")));
    expect(texts.size).toBe(3);
    const layer = svg().querySelector('g[data-layer="labels"]')!;
    expect(layer.querySelectorAll("text:has(tspan)")).toHaveLength(3);
  });
});

describe("when port labels show (point 4)", () => {
  it("not with Labels off", () => {
    show({ ports: true, labels: false });
    expect(screen.queryByTestId("label-port-a-p1")).toBeNull();
  });

  it("not with Ports off", () => {
    show({ ports: false });
    expect(screen.queryByTestId("label-port-a-p1")).toBeNull();
  });

  it("none for a hidden part; the other part keeps its label", () => {
    show();
    fireEvent.click(within(screen.getByTestId("part-row-a")).getByRole("checkbox", { name: "Show a" }));
    expect(screen.queryByTestId("label-port-a-p1")).toBeNull();
    expect(screen.queryByTestId("label-port-a-p3")).toBeNull();
    expect(tspan("b", "q").textContent).toBe("q");
  });
});
