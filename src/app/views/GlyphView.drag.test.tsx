import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";

/*
 * Contract: issue #96 slice B. New optional GlyphView props:
 *   editKnot?(instance: string, knotIndex: number, drop: {x:number;y:number}): Promise<{ok:true}|{ok:false;errors:string[]}>
 *   lockedKnots?: Record<string,string>   key `${instance}:${knotIndex}`, value the reason text
 *
 * Fixed by these tests:
 *  - Each knot dot of a stroke instance is a <circle data-testid="knot-<instance>-<knotIndex>"> (knotIndex is the
 *    index inside that instance's knots, instance is the stroke's id). A locked dot also has data-locked="true".
 *  - Drag = pointerdown on the dot, pointermove (and pointerup) on the <svg role="img">. The component converts
 *    client coordinates using svg.getBoundingClientRect() and the svg's viewBox (jsdom has no getScreenCTM, so do
 *    not use it), flips y (the drawing is inside scale(1,-1)), and calls editKnot once, on pointerup, with the
 *    last position. setPointerCapture is not stubbed here: call it only if it exists.
 *  - A locked knot's reason text is rendered visibly in the view whenever the knots layer shows.
 *  - A failed result renders an error Alert (role "alert") containing every message in errors.
 */

afterEach(cleanup);

// jsdom has no PointerEvent: without this fireEvent drops clientX/clientY.
beforeAll(() => {
  if (!("PointerEvent" in window)) {
    class PE extends MouseEvent {
      pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
    }
    (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
  }
});

type Ins = Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
const ins = {
  instances: [{
    id: "s1", part: "spline", kind: "stroke", closed: false, params: {},
    knots: [
      { at: [0, 0], dir: 0, width: 10 },
      { at: [100, 40], dir: 0, width: 10 },
      { at: [200, 100], dir: 0, width: 10 },
    ],
    ports: [], outline: [sq("s1.0")], bbox: bb, pointCount: 6, segmentTypes: [["line"]],
  }],
  trims: [], attaches: [], diagnostics: [], bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {},
} as unknown as Ins;

type Edit = NonNullable<Parameters<typeof GlyphView>[0]["editKnot"]>;
const SCALE = 2; // fake layout: 2 client px per viewBox unit, origin at client (10, 20)

function show(editKnot?: Edit, lockedKnots?: Record<string, string>) {
  const store = { getItem: () => null, setItem: () => {} };
  render(
    <ToolcribProvider>
      <GlyphView font="arcs" glyph="C" masters={["regular"]} inspect={() => ins} workspace="W" storage={store} editKnot={editKnot} lockedKnots={lockedKnots} />
    </ToolcribProvider>,
  );
  const svg = screen.getByRole("img", { name: "C regular" });
  const [vx, vy, vw, vh] = svg.getAttribute("viewBox")!.split(/\s+/).map(Number);
  svg.getBoundingClientRect = () => ({ left: 10, top: 20, width: vw * SCALE, height: vh * SCALE, right: 10 + vw * SCALE, bottom: 20 + vh * SCALE, x: 10, y: 20, toJSON() {} }) as DOMRect;
  // Client point for a font-unit point: the viewBox y axis is flipped (svg y = -font y).
  const client = (fx: number, fy: number) => ({ clientX: 10 + (fx - vx) * SCALE, clientY: 20 + (-fy - vy) * SCALE });
  return { svg, client };
}
const dot = (n: number) => screen.getByTestId(`knot-s1-${n}`);
// ToolcribProvider renders empty live regions with role=alert (data-ai-testid); only our Alert counts.
const alerts = () => screen.queryAllByRole("alert").filter((a) => !a.hasAttribute("data-ai-testid"));
const near = (a: { x: number; y: number }, x: number, y: number) => { expect(a.x).toBeCloseTo(x, 1); expect(a.y).toBeCloseTo(y, 1); };

describe("GlyphView knot drag", () => {
  it("renders one dot per knot with the documented test ids", () => {
    show(vi.fn());
    expect([0, 1, 2].every((n) => dot(n))).toBe(true);
  });

  it("pointermove alone calls nothing; release calls editKnot once with font-unit coordinates (y flipped)", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg, client } = show(editKnot);
    fireEvent.pointerDown(dot(1), { pointerId: 1, ...client(100, 40) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(110, 50) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(120, 30) });
    expect(editKnot).not.toHaveBeenCalled();
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(120, 30) });
    await waitFor(() => expect(editKnot).toHaveBeenCalledTimes(1));
    const [instance, index, drop] = editKnot.mock.calls[0]!;
    expect(instance).toBe("s1");
    expect(index).toBe(1);
    near(drop, 120, 30);
  });

  it("the dropped y is in font units (up is positive): dropping higher gives a bigger y", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg, client } = show(editKnot);
    fireEvent.pointerDown(dot(0), { pointerId: 1, ...client(0, 0) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(0, 70) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(0, 70) });
    await waitFor(() => expect(editKnot).toHaveBeenCalledTimes(1));
    expect(editKnot.mock.calls[0]![1]).toBe(0);
    near(editKnot.mock.calls[0]![2], 0, 70);
  });

  it("a click without movement does not call editKnot", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg, client } = show(editKnot);
    fireEvent.pointerDown(dot(1), { pointerId: 1, ...client(100, 40) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(100, 40) });
    await new Promise((r) => setTimeout(r, 20));
    expect(editKnot).not.toHaveBeenCalled();
  });

  it("pointermove with no knot pressed does nothing", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg, client } = show(editKnot);
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(50, 50) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(50, 50) });
    await new Promise((r) => setTimeout(r, 20));
    expect(editKnot).not.toHaveBeenCalled();
  });

  // Contract point 4 (#96 locks and labels): the reason is a lock note under the knot line in Details, not a free text block.
  it("a locked knot cannot be dragged and shows its reason", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const reason = "glyphs/C_.yaml, glyph C, knot side: x is `stem / 2`, not <ratio> * <name>";
    const { svg, client } = show(editKnot, { "s1:2": reason });
    expect(dot(2).getAttribute("data-locked")).toBe("true");
    expect(dot(1).getAttribute("data-locked")).not.toBe("true");
    expect(screen.getByTestId("detail-lock-s1-2").textContent).toContain(reason);
    fireEvent.pointerDown(dot(2), { pointerId: 1, ...client(200, 100) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(150, 60) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(150, 60) });
    await new Promise((r) => setTimeout(r, 20));
    expect(editKnot).not.toHaveBeenCalled();
  });

  it("a lock on one knot does not stop another knot of the same instance", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg, client } = show(editKnot, { "s1:2": "locked" });
    fireEvent.pointerDown(dot(0), { pointerId: 1, ...client(0, 0) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(20, 20) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(20, 20) });
    await waitFor(() => expect(editKnot).toHaveBeenCalledTimes(1));
  });

  it("a failed result shows an error Alert with every message", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: false, errors: ["glyphs/C_.yaml: width must be positive", "second problem"] });
    const { svg, client } = show(editKnot);
    expect(alerts()).toHaveLength(0);
    fireEvent.pointerDown(dot(1), { pointerId: 1, ...client(100, 40) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(120, 30) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(120, 30) });
    await waitFor(() => expect(alerts()).toHaveLength(1));
    const alert = alerts()[0]!;
    expect(alert.textContent).toContain("glyphs/C_.yaml: width must be positive");
    expect(alert.textContent).toContain("second problem");
  });

  it("a successful result shows no alert", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg, client } = show(editKnot);
    fireEvent.pointerDown(dot(1), { pointerId: 1, ...client(100, 40) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(120, 30) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(120, 30) });
    await waitFor(() => expect(editKnot).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(alerts()).toHaveLength(0);
  });

  it("without editKnot a drag does not throw", () => {
    const { svg, client } = show();
    fireEvent.pointerDown(dot(1), { pointerId: 1, ...client(100, 40) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(120, 30) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(120, 30) });
  });
});
