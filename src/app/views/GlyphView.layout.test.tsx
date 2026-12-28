import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";

/*
 * Contract: issue #96 "Contract: glyph view layout". Assumptions about what toolcrib's Accordion renders:
 *  - each header is a button with aria-expanded and aria-controls pointing at its panel element (open by default here);
 *  - a closed panel is unmounted only after its close animation, so tests after a collapse use waitFor.
 * "Outside the accordion" = not inside any of the four panels (found through aria-controls).
 */
afterEach(cleanup);
beforeAll(() => {
  if (!("PointerEvent" in window)) {
    class PE extends MouseEvent { pointerId: number; constructor(t: string, i: PointerEventInit = {}) { super(t, i); this.pointerId = i.pointerId ?? 1; } }
    (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
  }
});

type Ins = Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
const span = { file: "a.yaml", line: 1, col: 1, endLine: 1, endCol: 2 };
const make = (diagnostics: unknown[] = []) => ({
  instances: [
    { id: "a", part: "bar", kind: "stroke", closed: false, params: {},
      knots: [{ name: "p0", at: [10, 20], dir: 0, width: 5 }, { name: "p1", at: [30, 40], dir: 90, width: 5 }],
      ports: [{ name: "left", at: [10, 20] }], outline: [sq("a.0")], bbox: bb, pointCount: 12, segmentTypes: [["line"]] },
    { id: "r", part: "ring", kind: "shape", closed: true, params: {}, knots: [], ports: [], outline: [sq("r.0")], bbox: bb, pointCount: 6, segmentTypes: [["line"]] },
  ],
  trims: [], attaches: [], diagnostics, bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {},
}) as unknown as Ins;
const errDiag = { severity: "error", span, doc: "Glyph/C", path: "p", text: "t", message: "boom happened" };

type Edit = NonNullable<Parameters<typeof GlyphView>[0]["editKnot"]>;
function show(o: { ins?: Ins; locked?: Record<string, string>; editKnot?: Edit } = {}) {
  const store = { getItem: () => null, setItem: () => {} };
  render(
    <ToolcribProvider>
      <GlyphView font="arcs" glyph="C" masters={["regular", "bold"]} inspect={() => o.ins ?? make()} workspace="W" storage={store} lockedKnots={o.locked} editKnot={o.editKnot} />
    </ToolcribProvider>,
  );
}
const SECTIONS = ["Layers", "Parts", "Details", "Diagnostics"] as const;
// The vendored Accordion trigger renders a text chevron inside the button, so the accessible name is "Layers ▼": match the name at the start.
const header = (n: string) => screen.getByRole("button", { name: new RegExp("^" + n + "\\b") });
const panel = (n: string) => document.getElementById(header(n).getAttribute("aria-controls")!)!;
const area = () => screen.getByTestId("drawing-area");
const svg = () => screen.getByRole("img", { name: "C regular" });
const inAnyPanel = (el: Element) => SECTIONS.some((n) => panel(n).contains(el));
const follows = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const alerts = () => screen.queryAllByRole("alert").filter((a) => !a.hasAttribute("data-ai-testid") && (a.textContent ?? "").trim() !== "");
const closed = async (n: string) => { fireEvent.click(header(n)); await waitFor(() => expect(header(n).getAttribute("aria-expanded")).toBe("false")); };

describe("1. the drawing area", () => {
  it("Z01: has no fixed 24rem height, keeps a 24rem minimum, with the svg inside, filling it", () => {
    show();
    const s = (area() as HTMLElement).style;
    expect(s.height).not.toBe("24rem"); // the fixed height is gone: the area is as tall as the window allows
    expect(s.minHeight).toBe("24rem");
    expect(area().contains(svg())).toBe(true);
    expect(svg().getAttribute("width")).toBe("100%");
    expect(svg().getAttribute("height")).toBe("100%");
    expect(svg().getAttribute("preserveAspectRatio")).toBeNull(); // default meet: letterboxed, aspect kept
  });
});

describe("2 and 3. structure", () => {
  it("master selector and drawing area come before the accordion and are outside it", () => {
    show();
    const group = ["group", "radiogroup", "toolbar"].map((r) => screen.queryAllByRole(r, { name: /^master$/i })[0]).find(Boolean)!;
    expect(group).toBeTruthy();
    expect(inAnyPanel(group)).toBe(false);
    expect(inAnyPanel(area())).toBe(false);
    for (const n of SECTIONS) { expect(follows(group, header(n)), n).toBe(true); expect(follows(area(), header(n)), n).toBe(true); }
  });

  it("has four headers named exactly Layers, Parts, Details, Diagnostics, in that order, all open", () => {
    show();
    const hs = SECTIONS.map(header);
    hs.forEach((h, k) => { expect(h.getAttribute("aria-expanded"), SECTIONS[k]).toBe("true"); if (k) expect(follows(hs[k - 1]!, h)).toBe(true); });
  });

  it("each header carries a decorative lucide icon", () => {
    show();
    for (const n of SECTIONS) {
      const icon = header(n).querySelector("svg.lucide");
      expect(icon, n).not.toBeNull();
      expect(icon!.getAttribute("aria-hidden")).toBe("true");
    }
  });
});

describe("3. content placement", () => {
  it("Layers holds the layer switches and the guide legend", () => {
    show();
    for (const l of ["Outline", "Skeleton", "Knots", "Labels", "Handles", "Ports", "Guides", "Diagnostics"]) {
      const sw = screen.queryAllByRole("switch", { name: l })[0] ?? screen.getByRole("checkbox", { name: l });
      expect(panel("Layers").contains(sw), l).toBe(true);
    }
    expect(panel("Layers").contains(screen.getByTestId("guide-legend"))).toBe(true);
  });

  it("Parts holds the parts list with swatch, show checkbox and select toggle", () => {
    show();
    const p = panel("Parts");
    expect(p.contains(screen.getByTestId("parts-list"))).toBe(true);
    expect(within(p).getByTestId("part-swatch-a")).toBeTruthy();
    expect(within(p).getByRole("checkbox", { name: "Show a" })).toBeTruthy();
    expect(within(p).getByRole("button", { name: "Select a" })).toBeTruthy();
  });

  it("Details holds the per-part knot and port lists", () => {
    show();
    const p = panel("Details");
    expect(p.contains(screen.getByTestId("details"))).toBe(true);
    expect(within(p).getByTestId("detail-knot-a-0")).toBeTruthy();
    expect(within(p).getByTestId("detail-port-a-left")).toBeTruthy();
  });

  it("Diagnostics holds advance/lsb/rsb and No problems; lock notes moved to Details (contract point 4)", () => {
    show({ locked: { "a:1": "knot p1 is locked: x is stem / 2" } });
    const p = panel("Diagnostics");
    expect(p.textContent).toMatch(/advance 640/);
    expect(p.textContent).toMatch(/lsb 50/);
    expect(p.textContent).toMatch(/rsb 30/);
    expect(p.textContent).toMatch(/No problems/);
    expect(p.textContent).not.toContain("knot p1 is locked: x is stem / 2");
    expect(within(panel("Details")).getByTestId("detail-lock-a-1").textContent).toContain("knot p1 is locked: x is stem / 2");
  });

  it("Diagnostics holds the diagnostics list when there are problems", () => {
    show({ ins: make([errDiag]) });
    expect(panel("Diagnostics").contains(screen.getByTestId("diagnostics"))).toBe(true);
    expect(panel("Diagnostics").textContent).toContain("boom happened");
  });
});

describe("4. collapsing removes only that section's content", () => {
  const drawingIntact = () => { expect(area().contains(svg())).toBe(true); expect(svg().querySelector('g[data-layer="outline"]')).not.toBeNull(); };

  it("collapsing Parts removes the parts list; drawing and details remain", async () => {
    show();
    await closed("Parts");
    await waitFor(() => expect(screen.queryByTestId("parts-list")).toBeNull());
    drawingIntact();
    expect(screen.getByTestId("details")).toBeTruthy();
    expect(header("Layers").getAttribute("aria-expanded")).toBe("true");
  });

  it("collapsing Layers removes the switches and legend; drawing and parts remain", async () => {
    show();
    await closed("Layers");
    await waitFor(() => expect(screen.queryAllByRole("switch", { name: "Outline" })).toHaveLength(0));
    expect(screen.queryByTestId("guide-legend")).toBeNull();
    drawingIntact();
    expect(screen.getByTestId("parts-list")).toBeTruthy();
  });

  it("collapsing Details removes the knot lists; parts remain", async () => {
    show();
    await closed("Details");
    await waitFor(() => expect(screen.queryByTestId("details")).toBeNull());
    drawingIntact();
    expect(screen.getByTestId("parts-list")).toBeTruthy();
  });

  it("collapsing Diagnostics removes the summary and list but not the alert, and the drawing stays", async () => {
    show({ ins: make([errDiag]), locked: { "a:1": "locked reason here" } });
    await closed("Diagnostics");
    await waitFor(() => expect(screen.queryByTestId("diagnostics")).toBeNull());
    expect(screen.getByTestId("detail-lock-a-1").textContent).toContain("locked reason here"); // lives in Details now
    expect(document.body.textContent).not.toMatch(/advance 640/);
    drawingIntact();
    expect(alerts().map((a) => a.textContent).join(" ")).toContain("This glyph has errors");
  });

  it("a collapsed section can be opened again", async () => {
    show();
    await closed("Parts");
    await waitFor(() => expect(screen.queryByTestId("parts-list")).toBeNull());
    fireEvent.click(header("Parts"));
    expect(await screen.findByTestId("parts-list")).toBeTruthy();
  });
});

describe("5. alerts stay outside the accordion, below the drawing area", () => {
  it("the 'This glyph has errors' alert", () => {
    show({ ins: make([errDiag]) });
    const a = alerts().find((x) => /This glyph has errors/.test(x.textContent ?? ""))!;
    expect(a).toBeTruthy();
    expect(inAnyPanel(a)).toBe(false);
    expect(follows(area(), a)).toBe(true);
  });

  it("a failed drag result alert", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: false, errors: ["could not save a.yaml"] });
    show({ editKnot });
    const [vx, vy, vw, vh] = svg().getAttribute("viewBox")!.split(/\s+/).map(Number) as [number, number, number, number];
    svg().getBoundingClientRect = () => ({ left: 0, top: 0, width: vw * 2, height: vh * 2, right: vw * 2, bottom: vh * 2, x: 0, y: 0, toJSON() {} }) as DOMRect;
    const at = (fx: number, fy: number) => ({ clientX: (fx - vx) * 2, clientY: (-fy - vy) * 2 });
    fireEvent.pointerDown(screen.getByTestId("knot-a-0"), { pointerId: 1, ...at(10, 20) });
    fireEvent.pointerMove(svg(), { pointerId: 1, ...at(40, 50) });
    fireEvent.pointerUp(svg(), { pointerId: 1, ...at(40, 50) });
    await waitFor(() => expect(alerts().length).toBeGreaterThan(0));
    const a = alerts().find((x) => /could not save a\.yaml/.test(x.textContent ?? ""))!;
    expect(inAnyPanel(a)).toBe(false);
    expect(follows(area(), a)).toBe(true);
  });
});

describe("6. existing hooks are unchanged", () => {
  it("keeps the testids and attributes of the earlier slices", () => {
    show({ ins: make([errDiag]) });
    for (const id of ["parts-list", "part-row-a", "part-swatch-a", "guide-legend", "details", "details-a", "detail-knot-a-0", "detail-port-a-left", "diagnostics", "knot-a-0", "knot-a-1"]) {
      expect(screen.getByTestId(id), id).toBeTruthy();
    }
    expect(svg().querySelector('g[data-layer="guides"] line[data-guide="baseline"]')).not.toBeNull();
    expect(svg().querySelector('path[data-part="a"][data-selected]')).not.toBeNull();
  });
});
