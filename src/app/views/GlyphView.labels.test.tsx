import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";
import { glyphColors, layersKey } from "./glyphview.ts";

/*
 * Contract: issue #96 "locks and labels in the schematic", points 2 to 4 (points 1 and 5 are in glyphview.test.ts and
 * knotedit.test.ts). Hooks asserted:
 *  - locked knot circle (data-testid knot-<inst>-<n>, data-locked="true"): attribute fill = glyphColors(P).locked, r = 11,
 *    stroke = its part's stroke colour (the ring); unlocked: fill = part stroke, r = 8.
 *  - <g data-layer="labels"> with one <text> per knot of each shown part: data-testid label-<inst>-<n>, data-part, data-locked="true" when
 *    locked, text = knot name or its index, attribute fill = part stroke, pointer-events none (attribute or style), counter-flipped
 *    (a transform containing scale(1,-1) on the text or an element between it and the labels layer), attribute opacity dimmed like
 *    other layers. Port labels: label-port-<inst>-<name> (text = port name, data-part), only when Ports is also on.
 *  - Details: data-testid detail-lock-<inst>-<n> with the reason, after its detail-knot-<inst>-<n>, inside details-<inst>; only when Knots is on.
 */
afterEach(cleanup);

type Ins = Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
// a: stroke, knot 0 named p0, knot 1 unnamed (locked in these tests). b: stroke, two unnamed knots, port tip. r: shape.
const ins = {
  instances: [
    { id: "a", part: "bar", kind: "stroke", closed: false, params: {},
      knots: [{ name: "p0", at: [10, 20], dir: 0, width: 5 }, { at: [30, 40], dir: 90, width: 5 }],
      ports: [{ name: "left", at: [10, 20] }], outline: [sq("a.0")], bbox: bb, pointCount: 12, segmentTypes: [["line"]] },
    { id: "b", part: "arc", kind: "stroke", closed: false, params: {},
      knots: [{ at: [50, 60], dir: 0, width: 5 }, { at: [70, 80], dir: 0, width: 5 }],
      ports: [{ name: "tip", at: [70, 80] }], outline: [sq("b.0")], bbox: bb, pointCount: 9, segmentTypes: [["line"]] },
    { id: "r", part: "ring", kind: "shape", closed: true, params: {}, knots: [], ports: [], outline: [sq("r.0")], bbox: bb, pointCount: 6, segmentTypes: [["line"]] },
  ],
  trims: [], attaches: [], diagnostics: [], bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {},
} as unknown as Ins;
const C = glyphColors(3);
const REASON = "Knot 1: x is `stem / 2`, not <ratio> * <name>. Not draggable; edit it in the YAML.";

function show(o: { layers?: Record<string, boolean>; locked?: Record<string, string> } = {}) {
  const map = new Map<string, string>();
  if (o.layers) map.set(layersKey("W"), JSON.stringify(o.layers));
  const store = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); } };
  render(
    <ToolcribProvider>
      <GlyphView font="arcs" glyph="C" masters={["regular"]} inspect={() => ins} workspace="W" storage={store} lockedKnots={o.locked ?? { "a:1": REASON }} />
    </ToolcribProvider>,
  );
  return map;
}
const svg = () => screen.getByRole("img", { name: "C regular" });
const labelsLayer = () => svg().querySelector('g[data-layer="labels"]');
const label = (id: string) => screen.getByTestId(id);
const knot = (id: string) => screen.getByTestId(id);
const sw = (name: string) => (screen.queryAllByRole("switch", { name })[0] ?? screen.getByRole("checkbox", { name })) as HTMLElement;
const isOn = (name: string) => { const e = sw(name); return e.getAttribute("aria-checked") === "true" || (e as HTMLInputElement).checked === true; };
const follows = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("locked knots in the drawing (point 2)", () => {
  it("a locked knot is filled with the lock colour, larger (r 11 vs 8), ringed in its part colour", () => {
    show();
    const k = knot("knot-a-1");
    expect(k.getAttribute("data-locked")).toBe("true");
    expect(k.getAttribute("fill")).toBe(C.locked);
    expect(k.getAttribute("r")).toBe("11");
    expect(k.getAttribute("stroke")).toBe(C.parts[0]!.stroke);
    expect(C.parts.map((p) => p.stroke)).not.toContain(C.locked);
  });

  it("unlocked knots keep the part colour and r 8; the old grey fill is gone", () => {
    show();
    const k = knot("knot-a-0");
    expect(k.getAttribute("fill")).toBe(C.parts[0]!.stroke);
    expect(k.getAttribute("r")).toBe("8");
    expect(knot("knot-b-0").getAttribute("fill")).toBe(C.parts[1]!.stroke);
    expect(knot("knot-a-1").getAttribute("fill")).not.toBe("var(--ai-border)");
  });

  it("a locked knot in part b rings in part b's colour", () => {
    show({ locked: { "b:0": "x" } });
    expect(knot("knot-b-0").getAttribute("stroke")).toBe(C.parts[1]!.stroke);
    expect(knot("knot-b-0").getAttribute("fill")).toBe(C.locked);
  });
});

describe("labels layer (point 3)", () => {
  it("has a Labels switch, on by default, and draws the layer after the knots layer", () => {
    show();
    expect(isOn("Labels")).toBe(true);
    const knots = svg().querySelector('g[data-layer="knots"]')!;
    expect(labelsLayer()).not.toBeNull();
    expect(follows(knots, labelsLayer()!)).toBe(true);
  });

  it("one text per knot of each shown part: the name, or the index when unnamed", () => {
    show();
    expect(labelsLayer()!.querySelectorAll('text[data-testid^="label-"]:not([data-testid^="label-port-"])')).toHaveLength(4); // a:2 + b:2 + shape 0
    expect(label("label-a-0").textContent).toBe("p0");
    expect(label("label-a-1").textContent).toBe("1");
    expect(label("label-b-0").textContent).toBe("0");
    expect(label("label-b-1").textContent).toBe("1");
    expect(label("label-a-0").getAttribute("data-part")).toBe("a");
    expect(label("label-b-1").getAttribute("data-part")).toBe("b");
  });

  it("labels use the neutral knot-label colour, never intercept the pointer, and are counter-flipped", () => {
    show();
    const t = label("label-a-0");
    // Contract point 5 (#96 underlay/overlay): knot labels come from the neutral label palette, not the part colour.
    expect(t.getAttribute("fill")).toBe(C.labels.knot);
    expect(label("label-b-0").getAttribute("fill")).toBe(C.labels.knot);
    expect(t.getAttribute("pointer-events") === "none" || (t as unknown as SVGElement).style.pointerEvents === "none").toBe(true);
    let flipped = false;
    for (let el: Element | null = t; el && el !== labelsLayer()!.parentElement; el = el.parentElement) {
      if (/scale\(\s*1\s*,\s*-1\s*\)/.test(el.getAttribute("transform") ?? "")) flipped = true;
    }
    expect(flipped).toBe(true);
  });

  it("a locked knot's label carries data-locked, an unlocked one does not", () => {
    show();
    expect(label("label-a-1").getAttribute("data-locked")).toBe("true");
    expect(label("label-a-0").getAttribute("data-locked")).not.toBe("true");
  });

  it("port labels appear only with the Ports layer on", () => {
    show();
    expect(screen.queryByTestId("label-port-b-tip")).toBeNull();
    cleanup();
    show({ layers: { ports: true } });
    expect(label("label-port-b-tip").textContent).toBe("tip");
    // Contract point 3 (#96 ports): the per-name testid now sits on a <tspan> inside a shared <text>, which carries data-part.
    expect(label("label-port-b-tip").closest("text")!.getAttribute("data-part")).toBe("b");
    expect(label("label-port-a-left").textContent).toBe("left");
  });

  it("switching Labels off removes the layer and is persisted", () => {
    const store = show();
    fireEvent.click(sw("Labels"));
    expect(labelsLayer()).toBeNull();
    expect(JSON.parse(store.get(layersKey("W"))!)).toMatchObject({ labels: false });
  });

  it("a stored labels:false hides the layer from the start", () => {
    show({ layers: { labels: false } });
    expect(isOn("Labels")).toBe(false);
    expect(labelsLayer()).toBeNull();
  });

  it("a hidden part has no labels", () => {
    show({ layers: { ports: true } });
    fireEvent.click(within(screen.getByTestId("part-row-b")).getByRole("checkbox", { name: "Show b" }));
    expect(screen.queryByTestId("label-b-0")).toBeNull();
    expect(screen.queryByTestId("label-port-b-tip")).toBeNull();
    expect(label("label-a-0")).toBeTruthy();
  });

  it("selecting a part dims the other parts' labels like the other layers", () => {
    show();
    fireEvent.click(within(screen.getByTestId("part-row-a")).getByRole("button", { name: "Select a" }));
    expect(Number(label("label-a-0").getAttribute("opacity"))).toBe(1);
    expect(Number(label("label-b-0").getAttribute("opacity"))).toBeLessThan(1);
  });
});

describe("lock notes in Details (point 4)", () => {
  it("a locked knot's reason sits under its knot line in its part's section", () => {
    show();
    const note = screen.getByTestId("detail-lock-a-1");
    expect(note.textContent).toContain(REASON);
    expect(within(screen.getByTestId("details-a")).getByTestId("detail-lock-a-1")).toBe(note);
    expect(follows(screen.getByTestId("detail-knot-a-1"), note)).toBe(true);
  });

  it("the knot line itself does not carry the reason, and unlocked knots have no note", () => {
    show();
    expect(screen.getByTestId("detail-knot-a-1").textContent).not.toContain("Not draggable");
    expect(screen.queryByTestId("detail-lock-a-0")).toBeNull();
    expect(screen.queryByTestId("detail-lock-b-0")).toBeNull();
  });

  it("no notes when the Knots layer is off", () => {
    show({ layers: { knots: false } });
    expect(screen.queryByTestId("detail-lock-a-1")).toBeNull();
  });

  it("the reason is no longer shown in the Diagnostics section", () => {
    show();
    const trig = screen.getAllByRole("button").find((b) => /^Diagnostics\b/.test(b.textContent ?? "") && b.hasAttribute("aria-expanded"))!;
    expect(document.getElementById(trig.getAttribute("aria-controls")!)!.textContent).not.toContain("Not draggable");
  });
});
