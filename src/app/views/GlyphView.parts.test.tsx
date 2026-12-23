import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";
import { glyphColors, layersKey } from "./glyphview.ts";

/*
 * Contract: issue #96 "glyph view refactor" + the colour wheel amendment. Expected values are the contract text
 * and hand counts from the fixture below. Hooks the implementer must provide (all asserted here):
 *
 *  Parts list   data-testid="parts-list" containing one row per instance, data-testid="part-row-<id>", in instance order.
 *               Row text holds the id, the part name and "<N> points". In a row:
 *                 swatch  data-testid="part-swatch-<id>", attribute data-color = that part's stroke colour string
 *                 select  a <button> named "Select <id>" with aria-pressed "true"/"false"
 *                 show    a checkbox named "Show <id>", checked by default
 *  Drawing      every element a part draws in the outline, skeleton, knots, handles and ports layers carries
 *               data-part="<id>". Outline <path>s also carry data-selected="true"|"false" and attributes
 *               stroke (part stroke), fill (part fill), stroke-width, opacity. Skeleton <path> stroke = part stroke.
 *               Knot <circle> fill = part stroke (and keeps data-testid knot-<instance>-<index>).
 *               With a selection: selected outline has the larger stroke-width and opacity "1"; the other outlines
 *               have a smaller stroke-width and numeric opacity below 1. With no selection all are equal.
 *               Clicking an outline <path> selects its part (click again clears); so does the row's select button.
 *  Handles      in the handles layer every <line> has stroke = glyphColors(P).handles and every <circle> fill = it.
 *  Guides       each <line> in the guides layer has data-guide in baseline|left|advance|right and stroke = that colour.
 *               Legend: data-testid="guide-legend" with the text Baseline, Left edge, Advance, Right edge, and for each a
 *               swatch element data-guide-swatch="<name>" whose data-color is that guide's colour.
 *  Details      data-testid="details" with, per SHOWN part, data-testid="details-<id>" (data-selected="true" when selected),
 *               inside it a knot entry data-testid="detail-knot-<id>-<index>" and a port entry data-testid="detail-port-<id>-<portname>".
 *               A knot entry's text has its name (or the index when unnamed) and its at coordinates; a port entry its name and at.
 *  Diagnostics  the diagnostics list is data-testid="diagnostics".
 *  P (for glyphColors) is the number of instances, hidden ones included.
 */
afterEach(cleanup);

type Ins = Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
// a (bar): stroke, 2 named knots, 1 port.  b (arc): stroke, 2 unnamed knots, a handle pair, 1 port.  r (ring): shape, no knots.
const ins = {
  instances: [
    { id: "a", part: "bar", kind: "stroke", closed: false, params: {},
      knots: [{ name: "p0", at: [10, 20], dir: 0, width: 5 }, { name: "p1", at: [30, 40], dir: 90, width: 5 }],
      ports: [{ name: "left", at: [10, 20] }], outline: [sq("a.0")], bbox: bb, pointCount: 12, segmentTypes: [["line"]] },
    { id: "b", part: "arc", kind: "stroke", closed: false, params: {},
      knots: [{ at: [50, 60], dir: 0, width: 5, handleOut: [55, 60] }, { at: [70, 80], dir: 0, width: 5, handleIn: [65, 80] }],
      ports: [{ name: "tip", at: [70, 80] }], outline: [sq("b.0")], bbox: bb, pointCount: 9, segmentTypes: [["line"]] },
    { id: "r", part: "ring", kind: "shape", closed: true, params: {}, knots: [], ports: [], outline: [sq("r.0")], bbox: bb, pointCount: 6, segmentTypes: [["line"]] },
  ],
  trims: [], attaches: [], diagnostics: [], bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {},
} as unknown as Ins;
const C = glyphColors(3);
const IDS = ["a", "b", "r"];

function show(o: { masters?: string[]; layers?: Record<string, boolean> } = {}) {
  const store = { getItem: (k: string) => (k === layersKey("W") && o.layers ? JSON.stringify(o.layers) : null), setItem: () => {} };
  render(
    <ToolcribProvider>
      <GlyphView font="arcs" glyph="C" masters={o.masters ?? ["regular"]} inspect={() => ins} workspace="W" storage={store} />
    </ToolcribProvider>,
  );
}
const svg = () => screen.getByRole("img", { name: /^C / });
const layer = (id: string) => svg().querySelector(`g[data-layer="${id}"]`)!;
const outline = (id: string) => layer("outline").querySelector(`path[data-part="${id}"]`)!;
const row = (id: string) => screen.getByTestId(`part-row-${id}`);
const selectBtn = (id: string) => within(row(id)).getByRole("button", { name: `Select ${id}` });
const showBox = (id: string) => within(row(id)).getByRole("checkbox", { name: `Show ${id}` }) as HTMLInputElement;
const checked = (e: HTMLElement) => e.getAttribute("aria-checked") === "true" || (e as HTMLInputElement).checked === true;
const pressed = (id: string) => selectBtn(id).getAttribute("aria-pressed");
const num = (e: Element, a: string) => Number(e.getAttribute(a));
const ALL = { outline: true, skeleton: true, knots: true, handles: true, ports: true, guides: true };

describe("Parts list", () => {
  it("has one row per instance, in order, with id, part and points", () => {
    show();
    const rows = within(screen.getByTestId("parts-list")).getAllByTestId(/^part-row-/);
    expect(rows.map((r) => r.getAttribute("data-testid"))).toEqual(["part-row-a", "part-row-b", "part-row-r"]);
    expect(row("a").textContent).toMatch(/a.*bar.*12 points/);
    expect(row("b").textContent).toMatch(/b.*arc.*9 points/);
    expect(row("r").textContent).toMatch(/r.*ring.*6 points/);
  });

  it("each row has a swatch in that part's colour (stroke), distinct per part", () => {
    show();
    IDS.forEach((id, k) => expect(screen.getByTestId(`part-swatch-${id}`).getAttribute("data-color")).toBe(C.parts[k]!.stroke));
    expect(new Set(IDS.map((id) => screen.getByTestId(`part-swatch-${id}`).getAttribute("data-color"))).size).toBe(3);
  });

  it("all parts are shown and none selected at first", () => {
    show();
    for (const id of IDS) { expect(checked(showBox(id))).toBe(true); expect(pressed(id)).toBe("false"); }
  });
});

describe("part colours in the drawing", () => {
  it("outline uses fill tint and stroke colour, skeleton and knots use the stroke colour", () => {
    show({ layers: ALL });
    IDS.forEach((id, k) => {
      expect(outline(id).getAttribute("stroke")).toBe(C.parts[k]!.stroke);
      expect(outline(id).getAttribute("fill")).toBe(C.parts[k]!.fill);
    });
    expect(layer("skeleton").querySelector('path[data-part="a"]')!.getAttribute("stroke")).toBe(C.parts[0]!.stroke);
    expect(layer("skeleton").querySelector('path[data-part="b"]')!.getAttribute("stroke")).toBe(C.parts[1]!.stroke);
    expect(layer("skeleton").querySelector('path[data-part="r"]')).toBeNull(); // a shape has no centre line
    expect(screen.getByTestId("knot-a-0").getAttribute("fill")).toBe(C.parts[0]!.stroke);
    expect(screen.getByTestId("knot-b-1").getAttribute("fill")).toBe(C.parts[1]!.stroke);
  });

  it("the handles layer uses the one handle colour, not any part colour", () => {
    show({ layers: ALL });
    const lines = layer("handles").querySelectorAll("line"), dots = layer("handles").querySelectorAll("circle");
    expect(lines).toHaveLength(2);
    expect(dots).toHaveLength(2);
    lines.forEach((l) => expect(l.getAttribute("stroke")).toBe(C.handles));
    dots.forEach((d) => expect(d.getAttribute("fill")).toBe(C.handles));
    expect(C.parts.map((p) => p.stroke)).not.toContain(C.handles);
  });

  it("each guide line has its own colour and the legend names the four guides with swatches", () => {
    show({ layers: ALL });
    const names = ["baseline", "left", "advance", "right"] as const;
    for (const n of names) {
      const line = layer("guides").querySelector(`line[data-guide="${n}"]`)!;
      expect(line.getAttribute("stroke"), n).toBe(C.guides[n]);
    }
    const legend = screen.getByTestId("guide-legend");
    for (const t of ["Baseline", "Left edge", "Advance", "Right edge"]) expect(legend.textContent).toContain(t);
    for (const n of names) expect(legend.querySelector(`[data-guide-swatch="${n}"]`)!.getAttribute("data-color")).toBe(C.guides[n]);
  });
});

describe("selection", () => {
  it("the row button selects (aria-pressed), and pressing again clears", () => {
    show();
    fireEvent.click(selectBtn("b"));
    expect(pressed("b")).toBe("true");
    expect(pressed("a")).toBe("false");
    fireEvent.click(selectBtn("b"));
    expect(pressed("b")).toBe("false");
  });

  it("clicking an outline selects that part, again clears, and clicking another switches", () => {
    show();
    fireEvent.click(outline("a"));
    expect(pressed("a")).toBe("true");
    fireEvent.click(outline("b"));
    expect(pressed("a")).toBe("false");
    expect(pressed("b")).toBe("true");
    fireEvent.click(outline("b"));
    expect(pressed("b")).toBe("false");
  });

  it("selected is drawn heavier at full opacity; the others are dimmed", () => {
    show();
    fireEvent.click(selectBtn("a"));
    expect(outline("a").getAttribute("data-selected")).toBe("true");
    expect(outline("b").getAttribute("data-selected")).toBe("false");
    expect(num(outline("a"), "stroke-width")).toBeGreaterThan(num(outline("b"), "stroke-width"));
    expect(num(outline("a"), "stroke-width")).toBeGreaterThan(num(outline("r"), "stroke-width"));
    expect(num(outline("a"), "opacity")).toBe(1);
    expect(num(outline("b"), "opacity")).toBeLessThan(1);
    expect(num(outline("r"), "opacity")).toBeLessThan(1);
  });

  it("with no selection every outline looks the same (nothing dimmed)", () => {
    show();
    const w = IDS.map((id) => outline(id).getAttribute("stroke-width")), o = IDS.map((id) => outline(id).getAttribute("opacity"));
    expect(new Set(w).size).toBe(1);
    expect(new Set(o).size).toBe(1);
    expect(num(outline("a"), "opacity")).toBe(1);
    fireEvent.click(selectBtn("a"));
    fireEvent.click(selectBtn("a"));
    expect(IDS.map((id) => outline(id).getAttribute("stroke-width"))).toEqual(w);
  });

  it("changing the master clears the selection", () => {
    show({ masters: ["regular", "bold"] });
    fireEvent.click(selectBtn("a"));
    expect(pressed("a")).toBe("true");
    const group = ["group", "radiogroup", "toolbar"].map((r) => screen.queryAllByRole(r, { name: /^master$/i })[0]).find(Boolean)!;
    const item = ["radio", "button"].map((r) => within(group).queryAllByRole(r, { name: "bold" })[0]).find(Boolean)!;
    fireEvent.click(item);
    expect(pressed("a")).toBe("false");
  });
});

describe("show / hide", () => {
  it("a hidden part vanishes from every layer, keeping the others", () => {
    show({ layers: ALL });
    fireEvent.click(showBox("b"));
    expect(checked(showBox("b"))).toBe(false);
    expect(svg().querySelectorAll('[data-part="b"]')).toHaveLength(0);
    expect(screen.queryByTestId("knot-b-0")).toBeNull();
    expect(layer("handles").querySelectorAll("line")).toHaveLength(0); // the only handles were b's
    expect(layer("ports").querySelectorAll('[data-part="a"]').length).toBeGreaterThan(0);
    expect(outline("a")).toBeTruthy();
    expect(outline("r")).toBeTruthy();
    expect(row("b")).toBeTruthy(); // the row stays so it can be shown again
    fireEvent.click(showBox("b"));
    expect(outline("b")).toBeTruthy();
  });

  it("hiding a part keeps the other parts' colours (colours follow instance order)", () => {
    show();
    fireEvent.click(showBox("a"));
    expect(outline("r").getAttribute("stroke")).toBe(C.parts[2]!.stroke);
  });
});

describe("details list", () => {
  it("lists knots and ports of every shown part", () => {
    show();
    const d = screen.getByTestId("details");
    expect(within(d).getByTestId("details-a")).toBeTruthy();
    expect(within(d).getByTestId("details-b")).toBeTruthy();
    const k0 = within(d).getByTestId("detail-knot-a-0").textContent!;
    expect(k0).toContain("p0");
    expect(k0).toContain("10");
    expect(k0).toContain("20");
    const k1 = within(d).getByTestId("detail-knot-b-1").textContent!;
    expect(k1).toContain("1"); // unnamed: the index
    expect(k1).toContain("70");
    expect(k1).toContain("80");
    const p = within(d).getByTestId("detail-port-b-tip").textContent!;
    expect(p).toContain("tip");
    expect(p).toContain("70");
    expect(within(d).getByTestId("detail-port-a-left")).toBeTruthy();
  });

  it("lists entries even when the drawing layers for knots and ports are off", () => {
    show({ layers: { knots: false, ports: false } });
    expect(screen.getByTestId("detail-knot-a-0")).toBeTruthy();
    expect(screen.getByTestId("detail-port-a-left")).toBeTruthy();
  });

  it("hidden parts do not appear; showing them again brings them back", () => {
    show();
    fireEvent.click(showBox("a"));
    expect(screen.queryByTestId("details-a")).toBeNull();
    expect(screen.queryByTestId("detail-knot-a-0")).toBeNull();
    expect(screen.queryByTestId("detail-port-a-left")).toBeNull();
    expect(screen.getByTestId("details-b")).toBeTruthy();
    fireEvent.click(showBox("a"));
    expect(screen.getByTestId("detail-knot-a-0")).toBeTruthy();
  });

  it("the selected part's section is marked", () => {
    show();
    fireEvent.click(selectBtn("b"));
    expect(screen.getByTestId("details-b").getAttribute("data-selected")).toBe("true");
    expect(screen.getByTestId("details-a").getAttribute("data-selected")).not.toBe("true");
  });
});
