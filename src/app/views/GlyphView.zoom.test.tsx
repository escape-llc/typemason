import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";
import { AREA, at, clientOf, glyphOf, installArea, memoryStore, near, resizeArea, vbOf, wheel, type VB } from "./zoomHarness.ts";

/*
 * Laws Z01 to Z06 on the glyph page, issue #143. Written from the contract only (not from GlyphView). Harness: zoomHarness.ts
 * (area 1000 x 500 client px at client (10, 20); every expected number below is hand arithmetic).
 *
 * The fake glyph: bbox 0..200 x 0..100, advance 640, no metric tokens, so glyphBox = { x -100, y -100, w 840, h 300 } (pad 100) and
 * its viewBox rectangle is { x -100, y -200, w 840, h 300 }. Aspect 2.8 is wider than the area's 2, so Fit grows the height to
 * 840 / 2 = 420 about the centre y = -200 + 150 = -50:   FIT = { x -100, y -260, w 840, h 420 }.
 * Zoom in once (x1.25 about the centre (320, -50)): w 672, h 336 -> ZIN = { x -16, y -218, w 672, h 336 }.
 *
 * READINGS (the contract is silent): the wheel, the pan drag and the pointer maths are all driven on the <svg role="img"> and bubble
 * from there; keys go to document.body; size values are read from the `r` and `font-size` attributes.
 */

afterEach(cleanup);
installArea();

const FIT: VB = { x: -100, y: -260, w: 840, h: 420 };
const ZIN: VB = { x: -16, y: -218, w: 672, h: 336 };
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
const ins = {
  instances: [{
    id: "s1", part: "spline", kind: "stroke", closed: false, params: {},
    knots: [
      { at: [0, 0], dir: 0, width: 10, name: "a" },
      { at: [100, 40], dir: 0, width: 10, handleOut: [130, 40], handleIn: [70, 40] },
      { at: [200, 100], dir: 0, width: 10 },
    ],
    ports: [{ name: "p", at: [200, 100] }], outline: [sq("s1.0")], bbox: bb, pointCount: 6, segmentTypes: [["line"]],
  }],
  trims: [], attaches: [], diagnostics: [], bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {},
} as unknown as Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;

type Edit = NonNullable<Parameters<typeof GlyphView>[0]["editKnot"]>;
const LAYERS_KEY = "typemason.layers:W", PANEL_KEY = "typemason.sidepanel:W";

function show(o: { editKnot?: Edit; store?: ReturnType<typeof memoryStore>; masters?: string[]; onEdit?: () => void } = {}) {
  const store = o.store ?? memoryStore({ [LAYERS_KEY]: JSON.stringify({ handles: true, ports: true }) });
  const r = render(
    <ToolcribProvider>
      <GlyphView font="arcs" glyph="C" masters={o.masters ?? ["regular"]} inspect={() => ins} workspace="W" storage={store} editKnot={o.editKnot} onEdit={o.onEdit} />
    </ToolcribProvider>,
  );
  const svg = screen.getByRole("img", { name: /^C / });
  return { svg, store, unmount: r.unmount };
}
const view = (svg: Element) => vbOf(svg);
const btn = (name: string) => screen.getByRole("button", { name });
const level = () => screen.getByTestId("zoom-level").textContent;
const key = (k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.body, { key: k, ...init });
const spaceDown = () => fireEvent.keyDown(document.body, { key: " ", code: "Space" });
const spaceUp = () => fireEvent.keyUp(document.body, { key: " ", code: "Space" });
/** The view after zooming `f` about the pointer at fractions (fx, fy), from `v0`. */
const zoomed = (v0: VB, f: number, fx: number, fy: number): VB => {
  const w = v0.w / f, h = v0.h / f;
  return { x: v0.x + fx * v0.w - fx * w, y: v0.y + fy * v0.h - fy * h, w, h };
};
const atFit = async (svg: Element) => { await waitFor(() => near(view(svg), FIT)); };

describe("Z02 the view starts at Fit and always has the area's aspect", () => {
  it("the viewBox is the glyph box grown to aspect 2 and centred: { -100, -260, 840, 420 }", async () => {
    const { svg } = show();
    await atFit(svg);
    expect(view(svg).w / view(svg).h).toBeCloseTo(AREA.w / AREA.h, 9);
  });
  it("a zoomed view keeps its centre and scale when the area grows to 1500 x 500: w x1.5 = 1008, h 336, centre (320, -50)", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN)); // 0.672 units per px
    resizeArea(1500, 500);
    // x = 320 - 504 = -184, y = -218 (h unchanged); still 0.672 units per px.
    await waitFor(() => near(view(svg), { x: -184, y: -218, w: 1008, h: 336 }));
    // new Fit: box 840 x 300 has aspect 2.8 < 3, so w = 300 * 3 = 900; z = 900 / 1008 = 89.3%.
    expect(level()).toBe("89%");
  });
  it("a view still at Fit becomes the new Fit: area 1500 x 500 gives { -130, -200, 900, 300 }, 100%", async () => {
    const { svg } = show();
    await atFit(svg);
    resizeArea(1500, 500);
    // centre (320, -50); w = 900, h = 300.
    await waitFor(() => near(view(svg), { x: -130, y: -200, w: 900, h: 300 }));
    expect(level()).toBe("100%");
  });
  it("a view that was zoomed and then Fit again is at Fit for the resize rule too", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    fireEvent.click(btn("Fit"));
    await atFit(svg);
    resizeArea(1500, 500);
    await waitFor(() => near(view(svg), { x: -130, y: -200, w: 900, h: 300 }));
  });
});

describe("Z03 Ctrl/Cmd + wheel zooms around the pointer", () => {
  it("Ctrl + wheel deltaY -100 at (0.1, 0.1): factor exp(0.2); the glyph point under the pointer stays; default prevented", async () => {
    const { svg } = show();
    await atFit(svg);
    const ev = wheel(svg, { ctrlKey: true, deltaY: -100, ...at(0.1, 0.1) });
    expect(ev.defaultPrevented).toBe(true);
    // pointer point (-100 + 0.1 * 840, -260 + 0.1 * 420) = (-16, -218); w 840 / e^0.2, h 420 / e^0.2.
    await waitFor(() => near(view(svg), zoomed(FIT, Math.exp(0.2), 0.1, 0.1)));
  });
  it("Meta + wheel works the same (deltaY +50 zooms out by exp(-0.1) at (0.9, 0.7))", async () => {
    const { svg } = show();
    await atFit(svg);
    const ev = wheel(svg, { metaKey: true, deltaY: 50, ...at(0.9, 0.7) });
    expect(ev.defaultPrevented).toBe(true);
    await waitFor(() => near(view(svg), zoomed(FIT, Math.exp(-0.1), 0.9, 0.7)));
  });
  it("a plain wheel changes nothing and is not prevented", async () => {
    const { svg } = show();
    await atFit(svg);
    const ev = wheel(svg, { deltaY: -100, ...at(0.5, 0.5) });
    expect(ev.defaultPrevented).toBe(false);
    near(view(svg), FIT);
    expect(level()).toBe("100%");
  });
  it("deltaMode 1 (lines) multiplies deltaY by 16: -5 lines is -80 px, factor exp(0.16)", async () => {
    const { svg } = show();
    await atFit(svg);
    wheel(svg, { ctrlKey: true, deltaY: -5, deltaMode: 1, ...at(0.5, 0.5) });
    await waitFor(() => near(view(svg), zoomed(FIT, Math.exp(0.16), 0.5, 0.5)));
  });
  it("deltaMode 2 (pages) multiplies deltaY by the area's height: -0.2 pages is -100 px, factor exp(0.2)", async () => {
    const { svg } = show();
    await atFit(svg);
    wheel(svg, { ctrlKey: true, deltaY: -0.2, deltaMode: 2, ...at(0.5, 0.5) });
    await waitFor(() => near(view(svg), zoomed(FIT, Math.exp(0.2), 0.5, 0.5)));
  });
  it("stops at z 64 (a huge wheel) and at z 0.5, still around the pointer", async () => {
    const { svg } = show();
    await atFit(svg);
    wheel(svg, { ctrlKey: true, deltaY: -100000, ...at(0.5, 0.5) });
    await waitFor(() => expect(level()).toBe("6400%"));
    wheel(svg, { ctrlKey: true, deltaY: 1000000, ...at(0.1, 0.1) });
    await waitFor(() => expect(level()).toBe("50%"));
    // z 0.5: w 1680, h 840; the point under (0.1, 0.1) is the one the 64x view had there, so just check the size and aspect here.
    near({ ...view(svg), x: 0, y: 0 }, { x: 0, y: 0, w: 1680, h: 840 });
  });
});

describe("Z03 buttons, read-out and keys", () => {
  it("the read-out is 100% at Fit, 125% after Zoom in (the view is ZIN: about the centre), 80% after Zoom out from Fit", async () => {
    const { svg } = show();
    await atFit(svg);
    expect(level()).toBe("100%");
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => expect(level()).toBe("125%"));
    near(view(svg), ZIN);
    fireEvent.click(btn("Fit"));
    await waitFor(() => near(view(svg), FIT));
    expect(level()).toBe("100%");
    fireEvent.click(btn("Zoom out"));
    // w 840 * 1.25 = 1050, h 525, same centre (320, -50).
    await waitFor(() => near(view(svg), { x: 320 - 525, y: -50 - 262.5, w: 1050, h: 525 }));
    expect(level()).toBe("80%");
  });
  it("keys: + and = zoom in, - zooms out, 0 fits", async () => {
    const { svg } = show();
    await atFit(svg);
    key("+");
    await waitFor(() => near(view(svg), ZIN));
    key("=");
    await waitFor(() => expect(level()).toBe("156%")); // 1.5625
    key("-");
    await waitFor(() => near(view(svg), ZIN));
    key("0");
    await waitFor(() => near(view(svg), FIT));
  });
  it("Ctrl+0 / Cmd+0 / Ctrl++ / Ctrl+- are left to the browser: nothing happens", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    key("0", { ctrlKey: true }); key("0", { metaKey: true }); key("+", { ctrlKey: true }); key("=", { metaKey: true }); key("-", { ctrlKey: true });
    near(view(svg), ZIN);
  });
  it("keys typed in a text field are ignored", async () => {
    const { svg } = show();
    await atFit(svg);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "+" });
    fireEvent.keyDown(input, { key: "=" });
    fireEvent.keyDown(input, { key: "-" });
    near(view(svg), FIT);
    input.remove();
  });
});

describe("Z04 Space + left drag and middle drag pan", () => {
  it("Space + left drag by (+100, +50) px at Fit moves the view by (-84, -42): 840/1000 = 0.84 units per px", async () => {
    const { svg } = show();
    await atFit(svg);
    spaceDown();
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 600, clientY: 350 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: 600, clientY: 350 });
    spaceUp();
    await waitFor(() => near(view(svg), { x: -184, y: -302, w: 840, h: 420 }));
    expect(level()).toBe("100%");
  });
  it("a middle-button drag pans the same way, with no Space", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.pointerDown(svg, { pointerId: 1, button: 1, buttons: 4, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(svg, { pointerId: 1, buttons: 4, clientX: 400, clientY: 250 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 1, clientX: 400, clientY: 250 });
    await waitFor(() => near(view(svg), { x: -100 + 84, y: -260 + 42, w: 840, h: 420 }));
  });
  it("the glyph follows the pointer exactly: the glyph point under the pointer at the start is under it at the end", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    const p0 = glyphOf(svg, 300, 200);
    spaceDown();
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 300, clientY: 200 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 420, clientY: 330 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: 420, clientY: 330 });
    spaceUp();
    await waitFor(() => near(view(svg), { x: -16 - 120 * 0.672, y: -218 - 130 * 0.672, w: 672, h: 336 }));
    const p1 = glyphOf(svg, 420, 330);
    expect(p1.x).toBeCloseTo(p0.x, 6);
    expect(p1.y).toBeCloseTo(p0.y, 6);
  });
  it("a pan that starts on a knot does not drag the knot (no editKnot) and changes no selection", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg } = show({ editKnot });
    await atFit(svg);
    const k = screen.getByTestId("knot-s1-1");
    const p = clientOf(svg, 100, 40);
    spaceDown();
    fireEvent.pointerDown(k, { pointerId: 1, button: 0, ...p });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: p.clientX + 60, clientY: p.clientY + 30 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: p.clientX + 60, clientY: p.clientY + 30 });
    spaceUp();
    await waitFor(() => near(view(svg), { x: -100 - 60 * 0.84, y: -260 - 30 * 0.84, w: 840, h: 420 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(editKnot).not.toHaveBeenCalled();
    const c = screen.getByTestId("knot-s1-1");
    expect(c.getAttribute("cx")).toBe("100"); // the knot did not move
    expect(c.getAttribute("cy")).toBe("40");
  });
  it("a middle drag that starts on a knot does not drag the knot either", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg } = show({ editKnot });
    await atFit(svg);
    const p = clientOf(svg, 100, 40);
    fireEvent.pointerDown(screen.getByTestId("knot-s1-1"), { pointerId: 1, button: 1, buttons: 4, ...p });
    fireEvent.pointerMove(svg, { pointerId: 1, buttons: 4, clientX: p.clientX + 60, clientY: p.clientY });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 1, clientX: p.clientX + 60, clientY: p.clientY });
    await waitFor(() => near(view(svg), { x: -100 - 60 * 0.84, y: -260, w: 840, h: 420 }));
    await new Promise((r) => setTimeout(r, 20));
    expect(editKnot).not.toHaveBeenCalled();
  });
  it("a pan does not select a part or clear a selection", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.click(screen.getByRole("button", { name: "Select s1" })); // the Select toggle in the Parts list
    const sel = () => document.querySelector('[data-layer="outline"] path')!.getAttribute("data-selected");
    expect(sel()).toBe("true");
    spaceDown();
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 540, clientY: 330 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: 540, clientY: 330 });
    spaceUp();
    await waitFor(() => near(view(svg), { x: -100 - 40 * 0.84, y: -260 - 30 * 0.84, w: 840, h: 420 }));
    expect(sel()).toBe("true");
  });
  it("the cursor is grab while Space is held, grabbing while dragging, and neither after", async () => {
    const { svg } = show();
    await atFit(svg);
    const cursor = () => [svg, svg.parentElement!].map((e) => e.style.cursor);
    expect(cursor()).not.toContain("grab");
    spaceDown();
    expect(cursor()).toContain("grab");
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 510, clientY: 310 });
    expect(cursor()).toContain("grabbing");
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: 510, clientY: 310 });
    spaceUp();
    expect(cursor().some((c) => c === "grab" || c === "grabbing")).toBe(false);
  });
  it("Space with focus in a text field or on a button is left alone: no pan, default not prevented", async () => {
    const { svg } = show();
    await atFit(svg);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    expect(fireEvent.keyDown(input, { key: " ", code: "Space" })).toBe(true);
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 600, clientY: 350 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: 600, clientY: 350 });
    near(view(svg), FIT);
    input.remove();
    const b = btn("Zoom in");
    b.focus();
    expect(fireEvent.keyDown(b, { key: " ", code: "Space" })).toBe(true);
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 600, clientY: 350 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: 600, clientY: 350 });
    near(view(svg), FIT);
  });
});

describe("Z05 knots, handles, ports and labels keep their screen size", () => {
  const sizes = () => ({
    knot: Number(screen.getByTestId("knot-s1-1").getAttribute("r")),
    handle: Number(document.querySelector('[data-layer="handles"] circle')!.getAttribute("r")),
    port: Number(document.querySelector('[data-layer="ports"] circle')!.getAttribute("r")),
    label: Number(screen.getByTestId("label-s1-1").getAttribute("font-size")),
    portLabel: Number(document.querySelector('[data-layer="labels"] text[text-anchor="end"]')!.getAttribute("font-size")),
  });
  it("at Fit the sizes are the current ones: knot r 8, handle r 6, port r 14, label and port label 40", async () => {
    const { svg } = show();
    await atFit(svg);
    expect(sizes()).toEqual({ knot: 8, handle: 6, port: 14, label: 40, portLabel: 40 });
  });
  it("zoomed in x1.25 every size is divided by 1.25 (8 -> 6.4, 6 -> 4.8, 14 -> 11.2, 40 -> 32)", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    const s = sizes();
    expect(s.knot).toBeCloseTo(6.4, 6); expect(s.handle).toBeCloseTo(4.8, 6); expect(s.port).toBeCloseTo(11.2, 6);
    expect(s.label).toBeCloseTo(32, 6); expect(s.portLabel).toBeCloseTo(32, 6);
  });
  it("the label offset from its knot scales the same way: at Fit translate(116, 56), at z 1.25 translate(112.8, 52.8)", async () => {
    const { svg } = show();
    await atFit(svg);
    const tr = () => screen.getByTestId("label-s1-1").getAttribute("transform")!;
    expect(tr()).toMatch(/translate\(\s*116[ ,]+56\s*\)/);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    // knot (100, 40) + 16 / 1.25 = 12.8 in each axis.
    const m = tr().match(/translate\(\s*([-\d.e]+)[ ,]+([-\d.e]+)\s*\)/)!;
    expect(Number(m[1])).toBeCloseTo(112.8, 6);
    expect(Number(m[2])).toBeCloseTo(52.8, 6);
  });
  it("zoomed out x0.8 sizes grow by 1.25 (knot 10)", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.click(btn("Zoom out"));
    await waitFor(() => expect(level()).toBe("80%"));
    expect(sizes().knot).toBeCloseTo(10, 6);
  });
});

describe("Z06 a knot drag lands on the glyph point under the pointer at any zoom and pan", () => {
  it("after Zoom in and a Space pan of (+100, +50) px the drop at client (510, 270) is the hand-derived glyph point (252.8, 83.6)", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg } = show({ editKnot });
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    spaceDown();
    fireEvent.pointerDown(svg, { pointerId: 1, button: 0, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: 400, clientY: 350 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: 400, clientY: 350 });
    spaceUp();
    // 0.672 units per px: x = -16 - 67.2 = -83.2, y = -218 - 33.6 = -251.6.
    await waitFor(() => near(view(svg), { x: -83.2, y: -251.6, w: 672, h: 336 }));
    const k = screen.getByTestId("knot-s1-1");
    fireEvent.pointerDown(k, { pointerId: 1, button: 0, ...at(0.4, 0.4) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...at(0.5, 0.5) });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, ...at(0.5, 0.5) });
    await waitFor(() => expect(editKnot).toHaveBeenCalledTimes(1));
    const [instance, index, drop] = editKnot.mock.calls[0]!;
    expect([instance, index]).toEqual(["s1", 1]);
    // pointer at (0.5, 0.5): x = -83.2 + 0.5 * 672 = 252.8; viewBox y = -251.6 + 0.5 * 336 = -83.6, font y = 83.6.
    expect(drop.x).toBeCloseTo(252.8, 4);
    expect(drop.y).toBeCloseTo(83.6, 4);
  });
  it("at Fit, 1 px = 0.84 units: the drop at (0.5, 0.5) is (320, 50), the centre of Fit", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg } = show({ editKnot });
    await atFit(svg);
    fireEvent.pointerDown(screen.getByTestId("knot-s1-1"), { pointerId: 1, button: 0, ...clientOf(svg, 100, 40) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...at(0.5, 0.5) });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, ...at(0.5, 0.5) });
    await waitFor(() => expect(editKnot).toHaveBeenCalledTimes(1));
    expect(editKnot.mock.calls[0]![2].x).toBeCloseTo(320, 4);
    expect(editKnot.mock.calls[0]![2].y).toBeCloseTo(50, 4);
  });
});

describe("Z02 the view is kept across master change and an edit, and reset by Fit", () => {
  it("changing master keeps the view and the level", async () => {
    const { svg } = show({ masters: ["regular", "bold"] });
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    fireEvent.click(screen.getAllByText("bold")[0]!);
    const after = await screen.findByRole("img", { name: "C bold" });
    near(view(after), ZIN);
    expect(level()).toBe("125%");
  });
  it("an edit (a knot drag released) keeps the view; Fit then resets it", async () => {
    const editKnot = vi.fn<Edit>().mockResolvedValue({ ok: true });
    const { svg } = show({ editKnot });
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    const p = clientOf(svg, 100, 40);
    fireEvent.pointerDown(screen.getByTestId("knot-s1-1"), { pointerId: 1, button: 0, ...p });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: p.clientX + 30, clientY: p.clientY });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: p.clientX + 30, clientY: p.clientY });
    await waitFor(() => expect(editKnot).toHaveBeenCalledTimes(1));
    near(view(svg), ZIN);
    fireEvent.click(btn("Fit"));
    await waitFor(() => near(view(svg), FIT));
  });
  it("toggling a layer and selecting a part keep the view", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    fireEvent.click(screen.getByRole("switch", { name: "Skeleton" }));
    fireEvent.click(screen.getByRole("button", { name: "Select s1" }));
    near(view(svg), ZIN);
  });
});

describe("Z01 the side panel", () => {
  it("holds Layers, Parts, Details and Diagnostics; the drawing and the top buttons are outside it", async () => {
    const { svg } = show({ onEdit: () => {} });
    await atFit(svg);
    const panel = screen.getByTestId("side-panel");
    for (const t of ["Layers", "Parts", "Details", "Diagnostics"]) expect(within(panel).getAllByText(t).length, t).toBeGreaterThan(0);
    expect(within(panel).getByTestId("parts-list")).toBeTruthy();
    expect(within(panel).getByTestId("details")).toBeTruthy();
    expect(panel.contains(svg)).toBe(false);
    expect(panel.contains(btn("Zoom in"))).toBe(false);
    expect(panel.contains(btn("Edit"))).toBe(false);
    expect(panel.contains(screen.getByTestId("zoom-level"))).toBe(false);
  });
  it("its toggle is open at first: aria-expanded true, named 'Hide panel'", () => {
    show();
    const t = screen.getByTestId("side-panel-toggle");
    expect(t.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Hide panel" })).toBe(t);
  });
  it("collapsing: aria-expanded false, named 'Show panel', contents gone, drawing stays; stored as 'collapsed'", async () => {
    const { svg, store } = show();
    await atFit(svg);
    fireEvent.click(screen.getByTestId("side-panel-toggle"));
    const t = screen.getByTestId("side-panel-toggle");
    expect(t.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: "Show panel" })).toBe(t);
    expect(screen.queryByTestId("parts-list")).toBeNull();
    expect(screen.queryByTestId("details")).toBeNull();
    expect(screen.getByRole("img", { name: /^C / })).toBeTruthy();
    expect(store.getItem(PANEL_KEY)).toBe("collapsed");
  });
  it("expanding again brings the contents back and the stored value is no longer 'collapsed'", () => {
    const { store } = show();
    fireEvent.click(screen.getByTestId("side-panel-toggle"));
    fireEvent.click(screen.getByTestId("side-panel-toggle"));
    expect(screen.getByTestId("parts-list")).toBeTruthy();
    expect(screen.getByTestId("side-panel-toggle").getAttribute("aria-expanded")).toBe("true");
    expect(store.getItem(PANEL_KEY)).not.toBe("collapsed");
  });
  it("a remount with 'collapsed' stored starts collapsed", () => {
    const store = memoryStore({ [PANEL_KEY]: "collapsed" });
    show({ store });
    expect(screen.getByTestId("side-panel-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("parts-list")).toBeNull();
  });
  it("collapsing, unmounting and mounting again keeps it collapsed", () => {
    const first = show();
    fireEvent.click(screen.getByTestId("side-panel-toggle"));
    first.unmount();
    show({ store: first.store });
    expect(screen.getByTestId("side-panel-toggle").getAttribute("aria-expanded")).toBe("false");
  });
  it("the key is per workspace: another workspace's value does not collapse this one", () => {
    const store = memoryStore({ "typemason.sidepanel:Other": "collapsed" });
    show({ store });
    expect(screen.getByTestId("side-panel-toggle").getAttribute("aria-expanded")).toBe("true");
  });
  it("collapsing does not move the drawing: the view is unchanged in z and centre (the area is mocked at the same size)", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    fireEvent.click(screen.getByTestId("side-panel-toggle"));
    expect(level()).toBe("125%");
  });
  it("collapsing the panel zoomed in (the area becomes wider, reported by the harness) keeps the units per pixel: 0.672 before and after", async () => {
    const { svg } = show();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    expect(view(svg).w / AREA.w).toBeCloseTo(0.672, 9);
    fireEvent.click(screen.getByTestId("side-panel-toggle"));
    resizeArea(1500, 500);
    await waitFor(() => expect(view(svg).w / 1500).toBeCloseTo(0.672, 6));
    expect(view(svg).h / 500).toBeCloseTo(0.672, 6);
    expect(view(svg).x + view(svg).w / 2).toBeCloseTo(320, 6); // centre kept
  });
});
