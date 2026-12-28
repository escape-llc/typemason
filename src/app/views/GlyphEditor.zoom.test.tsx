import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { parse } from "yaml";
import { ToolcribProvider } from "#toolcrib";
import { GlyphEditor } from "./GlyphEditor.tsx";
import { AREA, at, clientOf, installArea, memoryStore, near, resizeArea, vbOf, wheel, type VB } from "./zoomHarness.ts";

/*
 * Laws Z01 to Z06 on the edit screen, issue #143. Written from the contract only (not from the new GlyphEditor code). The fake
 * inspector and glyph text are copied from GlyphEditor.unlock.test.tsx. Harness: zoomHarness.ts (area 1000 x 500 client px at
 * client (10, 20)).
 *
 * The fake glyph: bbox 0..200 x 0..150, advance 640, no metric tokens, so glyphBox = { x -100, y -100, w 840, h 350 }, viewBox
 * rectangle { x -100, y -250, w 840, h 350 }. Aspect 2.4 is wider than 2, so Fit grows the height to 840 / 2 = 420 about the centre
 * y = -250 + 175 = -75:   FIT = { x -100, y -285, w 840, h 420 }.
 * Zoom in once (x1.25 about the centre (320, -75)): w 672, h 336 -> ZIN = { x -16, y -243, w 672, h 336 }.
 *
 * READINGS: as in GlyphView.zoom.test.tsx; a browser sends a click on the svg after a pan, so the pan tests fire one; sizes are read
 * from `r` and `font-size`. Z06 compares a drag at Fit with the same glyph-point drag after zoom and pan (the contract's "the dropped
 * point is the glyph point under the pointer"): the written text must be identical.
 */

afterEach(cleanup);
installArea();

const FIT: VB = { x: -100, y: -285, w: 840, h: 420 };
const ZIN: VB = { x: -16, y: -243, w: 672, h: 336 };
const LAYERS_KEY = "typemason.layers:W", PANEL_KEY = "typemason.sidepanel:W";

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
          - { name: b, at: [100, 40], dir: 45, width: 10, tension: 0.5, in: { turn: -45 }, out: { turn: 45, scale: 2 } }
          - { name: c, at: [150, 80], dir: 0, width: 10, tension: 0.5 }
          - { name: e, at: [200, 80], dir: 90, width: 10, tension: 0.5, out: { turn: corner_turn } }
          - { name: d, at: [200, 150], dir: 90, width: 10, tension: 0.5 }
  spacing: { left: round, right: open }
`;
const SCOPE = { corner_turn: 20 };
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 150 };
type Props = Parameters<typeof GlyphEditor>[0];
type Inspected = NonNullable<ReturnType<Props["inspectSource"]>>;
type Side = { turn?: unknown; scale?: unknown };
type Knot = { name?: string; at: [number, number]; dir: unknown; tension?: unknown; in?: Side; out?: Side };

function fake(text: string): Inspected {
  const doc = parse(text) as { spec: { use: { id: string; with: { knots: Knot[] } }[] } };
  const val = (v: unknown) => (typeof v === "number" ? v : SCOPE[String(v) as keyof typeof SCOPE]);
  const ks = doc.spec.use[0]!.with.knots;
  const side = (s: Side | undefined) => (s === undefined ? undefined : { ...(s.turn !== undefined ? { turn: val(s.turn) } : {}), ...(s.scale !== undefined ? { scale: val(s.scale) } : {}) });
  const knots = ks.map((k, i) => {
    const dir = val(k.dir);
    const t = k.tension === undefined ? 0.5 : val(k.tension);
    const sIn = side(k.in), sOut = side(k.out);
    const end = (deg: number, len: number, sign: number): [number, number] => [k.at[0] + sign * len * Math.cos((deg * Math.PI) / 180), k.at[1] + sign * len * Math.sin((deg * Math.PI) / 180)];
    const first = i === 0, last = i === ks.length - 1;
    return {
      ...(k.name ? { name: k.name } : {}), at: k.at, dir, width: 10, ...(k.tension !== undefined ? { tension: t } : {}),
      ...(sIn ? { in: sIn } : {}), ...(sOut ? { out: sOut } : {}),
      ...(!first ? { handleIn: end(dir + (sIn?.turn ?? 0), 60 * t * (sIn?.scale ?? 1), -1) } : {}),
      ...(!last ? { handleOut: end(dir + (sOut?.turn ?? 0), 60 * t * (sOut?.scale ?? 1), 1) } : {}),
    };
  });
  return {
    instances: [{ id: "s1", part: "spline", kind: "stroke", closed: false, params: {}, tension: 0.5, knots, ports: [], outline: [sq("s1.0")], bbox: bb, pointCount: 6, segmentTypes: [["line"]] }],
    trims: [], attaches: [], diagnostics: [], bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {}, scope: SCOPE,
  } as unknown as Inspected;
}

function setup(o: { masters?: string[]; store?: ReturnType<typeof memoryStore> } = {}) {
  const store = o.store ?? memoryStore();
  const inspectSource = vi.fn((t: string) => fake(t));
  const save = vi.fn(async () => ({ ok: true as const }));
  const r = render(
    <ToolcribProvider>
      <GlyphEditor font="arcs" glyph="C" masters={o.masters ?? ["regular"]} source={SRC} inspectSource={inspectSource} save={save} onClose={() => {}} workspace="W" storage={store} />
    </ToolcribProvider>,
  );
  const svg = screen.getByRole("img", { name: /^C / });
  return { svg, store, inspectSource, unmount: r.unmount };
}
const view = (svg: Element) => vbOf(svg);
const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const level = () => screen.getByTestId("zoom-level").textContent;
const key = (k: string, init: KeyboardEventInit = {}) => fireEvent.keyDown(document.body, { key: k, ...init });
const spaceDown = () => fireEvent.keyDown(document.body, { key: " ", code: "Space" });
const spaceUp = () => fireEvent.keyUp(document.body, { key: " ", code: "Space" });
const knot = (i: number) => screen.getByTestId(`edit-knot-s1-${i}`);
const status = () => screen.getByTestId("edit-status").textContent;
const num = (el: Element, a: string) => Number(el.getAttribute(a));
const zoomed = (v0: VB, f: number, fx: number, fy: number): VB => {
  const w = v0.w / f, h = v0.h / f;
  return { x: v0.x + fx * v0.w - fx * w, y: v0.y + fy * v0.h - fy * h, w, h };
};
const atFit = async (svg: Element) => { await waitFor(() => near(view(svg), FIT)); };
/** Select knot i by a click at its current screen position. */
function select(svg: Element, i: number) {
  const p = clientOf(svg, num(knot(i), "cx"), num(knot(i), "cy"));
  fireEvent.pointerDown(knot(i), { pointerId: 1, button: 0, ...p });
  fireEvent.pointerUp(svg, { pointerId: 1, button: 0, ...p });
}
function dragHandle(svg: Element, side: "in" | "out", gx: number, gy: number) {
  const h = screen.getByTestId(`edit-handle-${side}`);
  fireEvent.pointerDown(h, { pointerId: 1, button: 0, ...clientOf(svg, num(h, "cx"), num(h, "cy")) });
  const to = clientOf(svg, gx, gy);
  fireEvent.pointerMove(svg, { pointerId: 1, ...to });
  fireEvent.pointerUp(svg, { pointerId: 1, button: 0, ...to });
}
const pan = (svg: Element, from: [number, number], to: [number, number], init: PointerEventInit = { button: 0 }) => {
  fireEvent.pointerDown(svg, { pointerId: 1, ...init, clientX: from[0], clientY: from[1] });
  fireEvent.pointerMove(svg, { pointerId: 1, buttons: init.button === 1 ? 4 : 1, clientX: to[0], clientY: to[1] });
  fireEvent.pointerUp(svg, { pointerId: 1, ...init, clientX: to[0], clientY: to[1] });
  fireEvent.click(svg, { clientX: to[0], clientY: to[1] }); // the click a browser sends to the capturing svg after a drag
};

describe("Z02 the view starts at Fit and always has the area's aspect", () => {
  it("the viewBox is { -100, -285, 840, 420 }, aspect 2", async () => {
    const { svg } = setup();
    await atFit(svg);
    expect(view(svg).w / view(svg).h).toBeCloseTo(AREA.w / AREA.h, 9);
  });
  it("a zoomed view keeps its centre and scale when the area grows to 1500 x 500: w x1.5 = 1008, h 336, centre (320, -75)", async () => {
    const { svg } = setup();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN)); // 0.672 units per px
    resizeArea(1500, 500);
    // x = 320 - 504 = -184, y = -243 (h unchanged).
    await waitFor(() => near(view(svg), { x: -184, y: -243, w: 1008, h: 336 }));
    // new Fit: box 840 x 350 has aspect 2.4 < 3, so w = 350 * 3 = 1050; z = 1050 / 1008 = 104.2%.
    expect(level()).toBe("104%");
  });
  it("a view still at Fit becomes the new Fit: area 1500 x 500 gives { -205, -250, 1050, 350 }, 100%", async () => {
    const { svg } = setup();
    await atFit(svg);
    resizeArea(1500, 500);
    // centre (320, -75); w = 1050, h = 350: x = 320 - 525, y = -75 - 175.
    await waitFor(() => near(view(svg), { x: -205, y: -250, w: 1050, h: 350 }));
    expect(level()).toBe("100%");
  });
  it("collapsing the panel zoomed in (wider area reported by the harness) keeps the units per pixel: 0.672 before and after", async () => {
    const { svg } = setup();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    fireEvent.click(screen.getByTestId("side-panel-toggle"));
    resizeArea(1500, 500);
    await waitFor(() => expect(view(svg).w / 1500).toBeCloseTo(0.672, 6));
    expect(view(svg).h / 500).toBeCloseTo(0.672, 6);
    expect(view(svg).x + view(svg).w / 2).toBeCloseTo(320, 6);
  });
});

describe("Z03 Ctrl/Cmd + wheel zooms around the pointer", () => {
  it("Ctrl + wheel deltaY -100 at (0.1, 0.1): factor exp(0.2) about that point; default prevented", async () => {
    const { svg } = setup();
    await atFit(svg);
    const ev = wheel(svg, { ctrlKey: true, deltaY: -100, ...at(0.1, 0.1) });
    expect(ev.defaultPrevented).toBe(true);
    await waitFor(() => near(view(svg), zoomed(FIT, Math.exp(0.2), 0.1, 0.1)));
  });
  it("Meta + wheel deltaY +50 at (0.9, 0.7): factor exp(-0.1)", async () => {
    const { svg } = setup();
    await atFit(svg);
    const ev = wheel(svg, { metaKey: true, deltaY: 50, ...at(0.9, 0.7) });
    expect(ev.defaultPrevented).toBe(true);
    await waitFor(() => near(view(svg), zoomed(FIT, Math.exp(-0.1), 0.9, 0.7)));
  });
  it("a plain wheel changes nothing and is not prevented", async () => {
    const { svg } = setup();
    await atFit(svg);
    const ev = wheel(svg, { deltaY: -100, ...at(0.5, 0.5) });
    expect(ev.defaultPrevented).toBe(false);
    near(view(svg), FIT);
    expect(level()).toBe("100%");
  });
  it("deltaMode 1 multiplies by 16 (-5 lines = -80 px), deltaMode 2 by the area height 500 (-0.2 pages = -100 px)", async () => {
    const { svg } = setup();
    await atFit(svg);
    wheel(svg, { ctrlKey: true, deltaY: -5, deltaMode: 1, ...at(0.5, 0.5) });
    await waitFor(() => near(view(svg), zoomed(FIT, Math.exp(0.16), 0.5, 0.5)));
    fireEvent.click(btn("Fit"));
    await waitFor(() => near(view(svg), FIT));
    wheel(svg, { ctrlKey: true, deltaY: -0.2, deltaMode: 2, ...at(0.5, 0.5) });
    await waitFor(() => near(view(svg), zoomed(FIT, Math.exp(0.2), 0.5, 0.5)));
  });
  it("stops at z 64 and at z 0.5", async () => {
    const { svg } = setup();
    await atFit(svg);
    wheel(svg, { ctrlKey: true, deltaY: -100000, ...at(0.5, 0.5) });
    await waitFor(() => expect(level()).toBe("6400%"));
    wheel(svg, { ctrlKey: true, deltaY: 1000000, ...at(0.1, 0.1) });
    await waitFor(() => expect(level()).toBe("50%"));
    expect(view(svg).w).toBeCloseTo(1680, 6);
  });
});

describe("Z03 buttons, read-out and keys", () => {
  it("100% at Fit; Zoom in gives 125% and ZIN; Fit resets; Zoom out gives 80%", async () => {
    const { svg } = setup();
    await atFit(svg);
    expect(level()).toBe("100%");
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => expect(level()).toBe("125%"));
    near(view(svg), ZIN);
    fireEvent.click(btn("Fit"));
    await waitFor(() => near(view(svg), FIT));
    fireEvent.click(btn("Zoom out"));
    await waitFor(() => near(view(svg), { x: 320 - 525, y: -75 - 262.5, w: 1050, h: 525 }));
    expect(level()).toBe("80%");
  });
  it("keys + = - 0 work; Ctrl/Cmd versions are ignored; keys in a text field are ignored", async () => {
    const { svg } = setup();
    await atFit(svg);
    key("+");
    await waitFor(() => near(view(svg), ZIN));
    key("=");
    await waitFor(() => expect(level()).toBe("156%"));
    key("-");
    await waitFor(() => near(view(svg), ZIN));
    key("0", { ctrlKey: true }); key("0", { metaKey: true }); key("+", { ctrlKey: true }); key("-", { metaKey: true });
    near(view(svg), ZIN);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "0" }); fireEvent.keyDown(input, { key: "+" }); fireEvent.keyDown(input, { key: "-" });
    near(view(svg), ZIN);
    input.remove();
    key("0");
    await waitFor(() => near(view(svg), FIT));
  });
  it("the existing Ctrl+Z / Ctrl+Y shortcuts still work next to the zoom keys", async () => {
    const { svg } = setup();
    await atFit(svg);
    select(svg, 1);
    dragHandle(svg, "out", 160, 40);
    await waitFor(() => expect(status()).toBe("Unsaved changes"));
    key("z", { ctrlKey: true });
    await waitFor(() => expect(status()).toBe("Saved"));
  });
});

describe("Z04 Space + left drag and middle drag pan", () => {
  it("Space + left drag by (+100, +50) px at Fit moves the view by (-84, -42)", async () => {
    const { svg } = setup();
    await atFit(svg);
    spaceDown();
    pan(svg, [500, 300], [600, 350]);
    spaceUp();
    await waitFor(() => near(view(svg), { x: -184, y: -327, w: 840, h: 420 }));
    expect(level()).toBe("100%");
  });
  it("a middle-button drag pans (-100, -50) px by (+84, +42), no Space", async () => {
    const { svg } = setup();
    await atFit(svg);
    pan(svg, [500, 300], [400, 250], { button: 1 });
    await waitFor(() => near(view(svg), { x: -16, y: -243, w: 840, h: 420 }));
  });
  it("zoomed in, the amount follows z: 0.672 units per px", async () => {
    const { svg } = setup();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    spaceDown();
    pan(svg, [300, 300], [400, 350]);
    spaceUp();
    await waitFor(() => near(view(svg), { x: -16 - 67.2, y: -243 - 33.6, w: 672, h: 336 }));
  });
  it("a pan that starts on a knot or a handle neither selects nor drags: no knot active, no edit, status Saved", async () => {
    const { svg } = setup();
    await atFit(svg);
    spaceDown();
    const p = clientOf(svg, num(knot(1), "cx"), num(knot(1), "cy"));
    fireEvent.pointerDown(knot(1), { pointerId: 1, button: 0, ...p });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: p.clientX + 60, clientY: p.clientY });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: p.clientX + 60, clientY: p.clientY });
    spaceUp();
    expect(knot(1).getAttribute("data-active")).toBe("false");
    expect(status()).toBe("Saved");
  });
  it("Space + press and release on a knot without moving does not select it", async () => {
    const { svg } = setup();
    await atFit(svg);
    spaceDown();
    const p = clientOf(svg, num(knot(2), "cx"), num(knot(2), "cy"));
    fireEvent.pointerDown(knot(2), { pointerId: 1, button: 0, ...p });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, ...p });
    spaceUp();
    expect(knot(2).getAttribute("data-active")).toBe("false");
  });
  it("a middle press on a knot does not select it", async () => {
    const { svg } = setup();
    await atFit(svg);
    const p = clientOf(svg, num(knot(2), "cx"), num(knot(2), "cy"));
    fireEvent.pointerDown(knot(2), { pointerId: 1, button: 1, buttons: 4, ...p });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 1, ...p });
    expect(knot(2).getAttribute("data-active")).toBe("false");
  });
  it("a pan on empty space does not deselect the active knot, even with the click the browser sends after it", async () => {
    const { svg } = setup();
    await atFit(svg);
    select(svg, 1);
    expect(knot(1).getAttribute("data-active")).toBe("true");
    spaceDown();
    pan(svg, [900, 450], [940, 470]);
    spaceUp();
    await waitFor(() => near(view(svg), { x: -100 - 40 * 0.84, y: -285 - 20 * 0.84, w: 840, h: 420 }));
    expect(knot(1).getAttribute("data-active")).toBe("true");
  });
  it("a pan is not an edit: status stays Saved and Undo stays disabled", async () => {
    const { svg } = setup();
    await atFit(svg);
    spaceDown();
    pan(svg, [500, 300], [600, 350]);
    spaceUp();
    expect(status()).toBe("Saved");
    expect(btn("Undo").disabled).toBe(true);
  });
  it("a pan does not start a handle drag when it starts on a handle", async () => {
    const { svg } = setup();
    await atFit(svg);
    select(svg, 1);
    const h = screen.getByTestId("edit-handle-out");
    const p = clientOf(svg, num(h, "cx"), num(h, "cy"));
    spaceDown();
    fireEvent.pointerDown(h, { pointerId: 1, button: 0, ...p });
    fireEvent.pointerMove(svg, { pointerId: 1, clientX: p.clientX + 80, clientY: p.clientY + 40 });
    fireEvent.pointerUp(svg, { pointerId: 1, button: 0, clientX: p.clientX + 80, clientY: p.clientY + 40 });
    spaceUp();
    await waitFor(() => near(view(svg), { x: -100 - 80 * 0.84, y: -285 - 40 * 0.84, w: 840, h: 420 }));
    expect(status()).toBe("Saved");
  });
  it("the cursor is grab while Space is held and grabbing while dragging", async () => {
    const { svg } = setup();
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
  it("Space with focus in a text field or on a button is left alone", async () => {
    const { svg } = setup();
    await atFit(svg);
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    expect(fireEvent.keyDown(input, { key: " ", code: "Space" })).toBe(true);
    pan(svg, [500, 300], [600, 350]);
    near(view(svg), FIT);
    input.remove();
    const b = btn("Zoom in");
    b.focus();
    expect(fireEvent.keyDown(b, { key: " ", code: "Space" })).toBe(true);
    pan(svg, [500, 300], [600, 350]);
    near(view(svg), FIT);
  });
});

describe("Z05 knots, handles and labels keep their screen size", () => {
  const sizes = () => ({
    knot: num(knot(2), "r"), active: num(knot(1), "r"),
    handle: num(screen.getByTestId("edit-handle-out"), "r"),
    label: num(screen.getByTestId("label-s1-1"), "font-size"),
  });
  it("at Fit: inactive knot r 14, active knot r 18, handle r 14, label 40", async () => {
    const { svg } = setup();
    await atFit(svg);
    select(svg, 1);
    expect(sizes()).toEqual({ knot: 14, active: 18, handle: 14, label: 40 });
  });
  it("zoomed in x1.25: 14 -> 11.2, 18 -> 14.4, 14 -> 11.2, 40 -> 32", async () => {
    const { svg } = setup();
    await atFit(svg);
    select(svg, 1);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    const s = sizes();
    expect(s.knot).toBeCloseTo(11.2, 6); expect(s.active).toBeCloseTo(14.4, 6); expect(s.handle).toBeCloseTo(11.2, 6); expect(s.label).toBeCloseTo(32, 6);
  });
  it("the label offset scales: knot b (100, 40) + 18 at Fit, + 14.4 at z 1.25", async () => {
    const { svg } = setup();
    await atFit(svg);
    const off = () => { const m = screen.getByTestId("label-s1-1").getAttribute("transform")!.match(/translate\(\s*([-\d.e]+)[ ,]+([-\d.e]+)\s*\)/)!; return [Number(m[1]), Number(m[2])]; };
    expect(off()).toEqual([118, 58]);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    expect(off()[0]).toBeCloseTo(114.4, 6);
    expect(off()[1]).toBeCloseTo(54.4, 6);
  });
});

describe("Z06 a handle drag lands on the glyph point under the pointer at any zoom and pan", () => {
  /** The text a drop of the out handle of knot b at glyph point (160, 40) writes, after `prepare` has set the view. */
  async function dropText(prepare: (svg: Element) => Promise<void> | void): Promise<string> {
    const { svg, inspectSource } = setup();
    await atFit(svg);
    await prepare(svg);
    select(svg, 1);
    inspectSource.mockClear();
    dragHandle(svg, "out", 160, 40);
    await waitFor(() => expect(status()).toBe("Unsaved changes"));
    const calls = inspectSource.mock.calls as unknown as [string][];
    return calls[calls.length - 1]![0];
  }
  it("the same glyph point dropped at Fit, after Zoom in x2, and after zoom + Space pan writes the same text (and changes it)", async () => {
    const atFitText = await dropText(() => {});
    expect(atFitText).not.toBe(SRC);
    cleanup();
    const zoomedText = await dropText(async () => {
      fireEvent.click(btn("Zoom in")); fireEvent.click(btn("Zoom in"));
      await waitFor(() => expect(level()).toBe("156%"));
    });
    expect(zoomedText).toBe(atFitText);
    cleanup();
    const pannedText = await dropText(async (svg) => {
      fireEvent.click(btn("Zoom in"));
      await waitFor(() => near(view(svg), ZIN));
      spaceDown();
      pan(svg, [300, 300], [400, 350]);
      spaceUp();
      await waitFor(() => near(view(svg), { x: -83.2, y: -243 - 33.6, w: 672, h: 336 }));
    });
    expect(pannedText).toBe(atFitText);
  });
  it("knot selection after zoom + pan picks the knot clicked (the click maths uses the view)", async () => {
    const { svg } = setup();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    select(svg, 2);
    expect(knot(2).getAttribute("data-active")).toBe("true");
  });
});

describe("Z02 the view is kept across master change, an edit, undo and redo; Fit resets it", () => {
  it("changing master keeps the view", async () => {
    const { svg } = setup({ masters: ["regular", "bold"] });
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    fireEvent.click(screen.getAllByText("bold")[0]!);
    const after = await screen.findByRole("img", { name: "C bold" });
    near(view(after), ZIN);
    expect(level()).toBe("125%");
  });
  it("selecting a knot, a drag edit, undo and redo keep the view; Fit resets it", async () => {
    const { svg } = setup();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    select(svg, 1);
    near(view(svg), ZIN);
    dragHandle(svg, "out", 160, 40);
    await waitFor(() => expect(status()).toBe("Unsaved changes"));
    near(view(svg), ZIN);
    fireEvent.click(btn("Undo"));
    await waitFor(() => expect(status()).toBe("Saved"));
    near(view(svg), ZIN);
    fireEvent.click(btn("Redo"));
    await waitFor(() => expect(status()).toBe("Unsaved changes"));
    near(view(svg), ZIN);
    fireEvent.click(btn("Fit"));
    await waitFor(() => near(view(svg), FIT));
  });
  it("layer and part switches keep the view", async () => {
    const { svg } = setup();
    await atFit(svg);
    fireEvent.click(btn("Zoom in"));
    await waitFor(() => near(view(svg), ZIN));
    fireEvent.click(screen.getByRole("switch", { name: "Skeleton" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Show s1" }));
    near(view(svg), ZIN);
  });
});

describe("Z01 the side panel", () => {
  it("holds the angle step, Unlock tangents, Make smooth, the knot panel, Layers and Parts; Back, Undo, Redo, Save, the status and the zoom controls are outside it", async () => {
    const { svg } = setup({ masters: ["regular", "bold"] });
    await atFit(svg);
    const panel = screen.getByTestId("side-panel");
    for (const id of ["edit-panel", "edit-angle-step", "edit-unlock", "edit-make-smooth", "edit-layers", "parts-list"]) expect(within(panel).getByTestId(id), id).toBeTruthy();
    expect(panel.contains(svg)).toBe(false);
    for (const n of ["Back to glyph", "Undo", "Redo", "Save", "Zoom in", "Zoom out", "Fit"]) expect(panel.contains(btn(n)), n).toBe(false);
    expect(panel.contains(screen.getByTestId("edit-status"))).toBe(false);
    expect(panel.contains(screen.getByTestId("zoom-level"))).toBe(false);
    expect(panel.contains(screen.getAllByText("bold")[0]!)).toBe(false); // the master switch stays in the top row
  });
  it("the toggle starts open (aria-expanded true, 'Hide panel')", () => {
    setup();
    const t = screen.getByTestId("side-panel-toggle");
    expect(t.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Hide panel" })).toBe(t);
  });
  it("collapsing: aria-expanded false, 'Show panel', contents gone, drawing and top row stay, stored as 'collapsed'", async () => {
    const { svg, store } = setup();
    await atFit(svg);
    fireEvent.click(screen.getByTestId("side-panel-toggle"));
    const t = screen.getByTestId("side-panel-toggle");
    expect(t.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("button", { name: "Show panel" })).toBe(t);
    for (const id of ["edit-panel", "edit-angle-step", "edit-unlock", "edit-make-smooth", "edit-layers", "parts-list"]) expect(screen.queryByTestId(id), id).toBeNull();
    expect(screen.getByRole("img", { name: /^C / })).toBeTruthy();
    expect(btn("Undo")).toBeTruthy();
    expect(store.getItem(PANEL_KEY)).toBe("collapsed");
  });
  it("expanding again restores the contents and the stored value is no longer 'collapsed'", () => {
    const { store } = setup();
    fireEvent.click(screen.getByTestId("side-panel-toggle"));
    fireEvent.click(screen.getByTestId("side-panel-toggle"));
    expect(screen.getByTestId("edit-panel")).toBeTruthy();
    expect(store.getItem(PANEL_KEY)).not.toBe("collapsed");
  });
  it("a remount reads 'collapsed' (it is shared with the glyph page through the same key and store)", () => {
    const store = memoryStore({ [PANEL_KEY]: "collapsed" });
    setup({ store });
    expect(screen.getByTestId("side-panel-toggle").getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("edit-panel")).toBeNull();
  });
  it("another workspace's value does not collapse this one", () => {
    setup({ store: memoryStore({ "typemason.sidepanel:Other": "collapsed" }) });
    expect(screen.getByTestId("side-panel-toggle").getAttribute("aria-expanded")).toBe("true");
  });
  it("the layer switches still store under the layers key, untouched by the panel", () => {
    const { store } = setup();
    fireEvent.click(screen.getByRole("switch", { name: "Skeleton" }));
    expect(store.getItem(LAYERS_KEY)).toContain('"skeleton":false');
  });
});
