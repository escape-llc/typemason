import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { parse } from "yaml";
import { ToolcribProvider } from "#toolcrib";
import { GlyphEditor } from "./GlyphEditor.tsx";

/*
 * Contract: issue #122, newest comment "Contract for PR 2: the Edit screen". Written without reading GlyphEditor.
 * Expected numbers are hand arithmetic (see FAKE below). Assumptions the contract leaves open are listed in the report:
 *  - cx/cy of the handle circles are font units (as the glyph view's knot dots are), so "the dot follows the pointer" can be read from them.
 *  - Clicking an empty part of the svg is pointerdown + pointerup on the svg itself (a click event is fired too).
 */

afterEach(cleanup);

beforeAll(() => {
  if (!("PointerEvent" in window)) {
    class PE extends MouseEvent {
      pointerId: number;
      constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
    }
    (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
  }
});

type Props = Parameters<typeof GlyphEditor>[0];
type Inspected = NonNullable<ReturnType<Props["inspectSource"]>>;
type SaveResult = { ok: true } | { ok: false; errors: string[] };

// ---- the glyph text. Four knots of stroke s1 (stroke tension 0.5 from the part default).
//   a (0,0)     dir 0   own tension 0.5       : out handle only
//   b (100,40)  dir 0   own tension 0.5       : in and out, both free
//   c (150,80)  dir stem_dir (=0)  no tension : in and out, dir is locked (an expression), tension is the stroke's 0.5
//   d (200,100) dir 45  tension round_tension (=0.58): in handle only, tension is locked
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
          - { name: c, at: [150, 80], dir: stem_dir, width: 10 }
          - { name: d, at: [200, 100], dir: 45, width: 10, tension: round_tension }
  spacing: { left: round, right: open }
`;
const SCOPE = { stem_dir: 0, round_tension: 0.58 };
// The outline follows the knots AND their handles (cubic through c1 = handleOut, c2 = handleIn), so a handle edit changes the path text.
type P = [number, number];
const curveOutline = (ks: { at: P; handleIn?: P; handleOut?: P }[]) => ({ id: "s1.0", start: ks[0]!.at, segments: ks.slice(1).map((k, i) => ({ type: "curve", c1: ks[i]!.handleOut ?? ks[i]!.at, c2: k.handleIn ?? k.at, to: k.at })) });
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };

type Knot = { name?: string; at: [number, number]; dir: unknown; tension?: unknown };
/**
 * Fake inspection. Reads the knots out of the text. A handle is `60 * effective tension` long (so the stroke's 0.5 gives 30),
 * out handle at at + len * (cos dir, sin dir), in handle on the opposite side. The first knot has no in handle, the last no out handle.
 * `extra` adds diagnostics to every text for which `when(text)` is true.
 */
function fake(text: string, master: string, extra?: { when: (t: string) => boolean; diag: { severity: "error" | "warning"; message: string } }): Inspected {
  const doc = parse(text) as { spec: { use: { id: string; with: { knots: Knot[] } }[] } };
  const inst = doc.spec.use[0]!;
  const val = (v: unknown) => (typeof v === "number" ? v : SCOPE[String(v) as keyof typeof SCOPE]);
  const ks = inst.with.knots;
  const knots = ks.map((k, i) => {
    const dir = val(k.dir);
    const t = k.tension === undefined ? 0.5 : val(k.tension);
    const len = 60 * t;
    const r = (dir * Math.PI) / 180;
    const dx = len * Math.cos(r), dy = len * Math.sin(r);
    return {
      ...(k.name ? { name: k.name } : {}), at: k.at, dir, width: 10,
      ...(k.tension !== undefined ? { tension: t } : {}),
      ...(i > 0 ? { handleIn: [k.at[0] - dx, k.at[1] - dy] } : {}),
      ...(i < ks.length - 1 ? { handleOut: [k.at[0] + dx, k.at[1] + dy] } : {}),
    };
  });
  const diagnostics = extra && extra.when(text) ? [{ ...extra.diag, doc: "Glyph/C", path: "", text: "", span: undefined }] : [];
  return {
    instances: [{ id: "s1", part: "spline", kind: "stroke", closed: false, params: {}, tension: 0.5, knots, ports: [], outline: [curveOutline(knots as never)], bbox: bb, pointCount: 6, segmentTypes: [["line"]] }],
    trims: [], attaches: [], diagnostics, bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {}, scope: SCOPE, __master: master,
  } as unknown as Inspected;
}

type Extra = Parameters<typeof fake>[2];
const SCALE = 2;

function setup(o: { source?: string; masters?: string[]; extra?: Extra; save?: (t: string) => Promise<SaveResult> } = {}) {
  const inspectSource = vi.fn((t: string, m: string) => fake(t, m, o.extra));
  const save = vi.fn<(t: string) => Promise<SaveResult>>(o.save ?? (async () => ({ ok: true })));
  const onClose = vi.fn();
  render(
    <ToolcribProvider>
      <GlyphEditor font="arcs" glyph="C" masters={o.masters ?? ["regular"]} source={o.source ?? SRC} inspectSource={inspectSource} save={save} onClose={onClose} />
    </ToolcribProvider>,
  );
  return { inspectSource, save, onClose, ...stub("C regular") };
}
function stub(name: string) {
  const svg = screen.getByRole("img", { name });
  const [vx, vy, vw, vh] = svg.getAttribute("viewBox")!.split(/\s+/).map(Number) as [number, number, number, number];
  svg.getBoundingClientRect = () => ({ left: 10, top: 20, width: vw * SCALE, height: vh * SCALE, right: 10 + vw * SCALE, bottom: 20 + vh * SCALE, x: 10, y: 20, toJSON() {} }) as DOMRect;
  const client = (fx: number, fy: number) => ({ clientX: 10 + (fx - vx) * SCALE, clientY: 20 + (-fy - vy) * SCALE });
  return { svg, client };
}

const knot = (i: number) => screen.getByTestId(`edit-knot-s1-${i}`);
const hIn = () => screen.queryByTestId("edit-handle-in");
const hOut = () => screen.queryByTestId("edit-handle-out");
const alerts = () => screen.queryAllByRole("alert").filter((a) => !a.hasAttribute("data-ai-testid"));
const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const off = (b: HTMLElement) => (b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true";
const status = () => screen.getByTestId("edit-status").textContent;
const activeCount = () => [0, 1, 2, 3].filter((i) => knot(i).getAttribute("data-active") === "true").length;
const num = (el: Element, a: string) => Number(el.getAttribute(a));

type Ctl = ReturnType<typeof stub>;
function select(c: Ctl, i: number) {
  const k = knot(i);
  const p = c.client(num(k, "cx"), num(k, "cy"));
  fireEvent.pointerDown(k, { pointerId: 1, ...p });
  fireEvent.pointerUp(c.svg, { pointerId: 1, ...p });
}
function clickEmpty(c: Ctl) {
  const p = c.client(-50, -50);
  fireEvent.pointerDown(c.svg, { pointerId: 1, ...p });
  fireEvent.pointerUp(c.svg, { pointerId: 1, ...p });
  fireEvent.click(c.svg);
}
/** Drag the (already visible) handle to a font-unit point. */
function dragTo(c: Ctl, handle: HTMLElement, x: number, y: number) {
  const from = c.client(num(handle, "cx"), num(handle, "cy"));
  fireEvent.pointerDown(handle, { pointerId: 1, ...from });
  fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(x, y) });
  fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(x, y) });
}
/** Select knot i and drag one of its handles to (x, y). */
function edit(c: Ctl, i: number, side: "in" | "out", x: number, y: number) {
  if (knot(i).getAttribute("data-active") !== "true") select(c, i);
  dragTo(c, (side === "in" ? hIn() : hOut())!, x, y);
}
const knots = (text: string) => (parse(text) as { spec: { use: { with: { knots: Record<string, unknown>[] } }[] } }).spec.use[0]!.with.knots;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lastText = (m: { calls: any[][] }) => m.calls[m.calls.length - 1]![0] as string;


/*
 * Contract: issue #122 "Bug (owner report): in the editor, dragging selects all the label text ...; the schematic must update in real time".
 *  1. After the first pointermove of a handle drag the drawing (outline, skeleton, knots, active handles) shows the geometry of the snapped result
 *     (dragHandle -> snapHandleDrag -> planKnotHandleEdit -> inspect the planned text), updated on every pointermove. Nothing is recorded until release.
 *  2. The panel dir/tension readout is live and snapped during the drag.
 *  3. Release commits the last preview (one undo entry). A refused drag, or pointercancel, shows the committed geometry again.
 *  4. A drag that snaps to the current values shows no change and records nothing.
 *  5. The edit canvas (and the glyph page drawing area) is user-select: none.
 * Geometry of the fake: a handle is 60 * tension long along dir. Knot a: at (0,0), dir 0, tension 0.5, out handle at (30,0).
 * Snap steps: 15 degrees, 0.05 tension. Raw result of dropping at angle T, distance L (KE14, segment a -> b (100,40), b din 0):
 *   (0,30):  dir 90, M = (0,40), t = 40, tension 30 / 40 = 0.75 -> fake handle 60 * 0.75 = (0,45)
 *   (0,60):  dir 90, tension 60 / 40 = 1.5                      -> fake handle (0,90)
 *   angle 20, L 35: dir 20 -> 15; the tangents do not meet (s < 0), fallback tension 35 * 0.5 / 35.901 = 0.487 -> 0.5 -> handle 30 * (cos 15, sin 15) = (28.98, 7.76)
 */
const out = () => screen.getByTestId("edit-handle-out");
const pos = (el: Element) => ({ x: Number(el.getAttribute("cx")), y: Number(el.getAttribute("cy")) });
const near = (el: Element, x: number, y: number) => { const p = pos(el); expect(p.x).toBeCloseTo(x, 1); expect(p.y).toBeCloseTo(y, 1); };
const ds = (svg: Element, sel: string) => Array.from(svg.querySelectorAll(sel)).map((p) => p.getAttribute("d")).join("|");
const outlineD = (svg: Element) => ds(svg, 'path[data-part="s1"]:not([fill="none"])');
const skeletonD = (svg: Element) => ds(svg, 'path[data-part="s1"][fill="none"]');
const polar = (angle: number, len: number): [number, number] => [len * Math.cos((angle * Math.PI) / 180), len * Math.sin((angle * Math.PI) / 180)];
const panel = () => screen.getByTestId("edit-panel-knot").textContent!;

function begin(c: ReturnType<typeof setup>) {
  if (knot(0).getAttribute("data-active") !== "true") select(c, 0);
  fireEvent.pointerDown(out(), { pointerId: 1, ...c.client(30, 0) });
}
const move = (c: ReturnType<typeof setup>, x: number, y: number) => fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(x, y) });
const release = (c: ReturnType<typeof setup>, x: number, y: number) => fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(x, y) });

describe("live preview during a handle drag", () => {
  it("a pointerdown alone changes nothing", () => {
    const c = setup();
    select(c, 0);
    const d0 = outlineD(c.svg);
    fireEvent.pointerDown(out(), { pointerId: 1, ...c.client(30, 0) });
    expect(outlineD(c.svg)).toBe(d0);
    near(out(), 30, 0);
  });

  it("after the first pointermove the handle dot, the outline path and the skeleton path have changed, before pointerup", () => {
    const c = setup();
    select(c, 0);
    const o0 = outlineD(c.svg), s0 = skeletonD(c.svg);
    begin(c);
    move(c, 0, 30);
    near(out(), 0, 45);
    expect(outlineD(c.svg)).not.toBe(o0);
    expect(skeletonD(c.svg)).not.toBe(s0);
  });

  it("every further pointermove updates the drawing again", () => {
    const c = setup();
    begin(c);
    move(c, 0, 30);
    const o1 = outlineD(c.svg), s1 = skeletonD(c.svg);
    move(c, 0, 60);
    near(out(), 0, 90);
    expect(outlineD(c.svg)).not.toBe(o1);
    expect(skeletonD(c.svg)).not.toBe(s1);
    move(c, 0, 30);
    near(out(), 0, 45);
    expect(outlineD(c.svg)).toBe(o1);
    expect(skeletonD(c.svg)).toBe(s1);
  });

  it("the preview is snapped: dropping at angle 20, length 35 shows dir 15, tension 0.5 (handle at (28.98, 7.76))", () => {
    const c = setup();
    begin(c);
    move(c, ...polar(20, 35));
    near(out(), 28.98, 7.76);
  });

  it("the knot dots do not move, and the other knots' handles are not shown", () => {
    const c = setup();
    begin(c);
    const before = [0, 1, 2, 3].map((i) => pos(knot(i)));
    move(c, 0, 60);
    expect([0, 1, 2, 3].map((i) => pos(knot(i)))).toEqual(before);
    expect(screen.queryAllByTestId("edit-handle-out")).toHaveLength(1);
  });

  it("nothing is recorded during the drag: status Saved, Undo, Redo and Save disabled", () => {
    const c = setup();
    begin(c);
    move(c, 0, 30);
    move(c, 0, 60);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(off(btn("Redo"))).toBe(true);
    expect(off(btn("Save"))).toBe(true);
    expect(c.save).not.toHaveBeenCalled();
  });

  it("the panel dir and tension are live and snapped during the drag", () => {
    const c = setup();
    begin(c);
    move(c, 0, 30);
    expect(panel()).toContain("dir 90.00");
    expect(panel()).toContain("tension 0.750");
    move(c, 0, 60);
    expect(panel()).toContain("dir 90.00");
    expect(panel()).toContain("tension 1.500");
    move(c, ...polar(20, 35));
    expect(panel()).toContain("dir 15.00");
    expect(panel()).toContain("tension 0.500");
  });
});

describe("release commits the last preview", () => {
  it("the committed geometry equals the last preview and the text has dir 90, tension 1.5", () => {
    const c = setup();
    begin(c);
    move(c, 0, 30);
    move(c, 0, 60);
    const o = outlineD(c.svg), s = skeletonD(c.svg);
    release(c, 0, 60);
    near(out(), 0, 90);
    expect(outlineD(c.svg)).toBe(o);
    expect(skeletonD(c.svg)).toBe(s);
    const a = knots(lastText(c.inspectSource.mock))[0]!;
    expect(a.dir).toBe(90);
    expect(a.tension).toBe(1.5);
    expect(status()).toBe("Unsaved changes");
  });

  it("the release position decides if it differs from the last move: moves to (0,30), release at (0,60) commits tension 1.5", () => {
    const c = setup();
    begin(c);
    move(c, 0, 30);
    release(c, 0, 60);
    expect(knots(lastText(c.inspectSource.mock))[0]!.tension).toBe(1.5);
  });

  it("one drag is one undo entry: a single Undo restores the original drawing and the clean state", () => {
    const c = setup();
    select(c, 0);
    const o0 = outlineD(c.svg), s0 = skeletonD(c.svg);
    begin(c);
    move(c, 0, 30);
    move(c, 0, 45);
    move(c, 0, 60);
    release(c, 0, 60);
    fireEvent.click(btn("Undo"));
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(outlineD(c.svg)).toBe(o0);
    expect(skeletonD(c.svg)).toBe(s0);
    near(out(), 30, 0);
  });

  it("a second drag after the first previews from the committed state", () => {
    const c = setup();
    begin(c);
    release(c, 0, 60);
    fireEvent.pointerDown(out(), { pointerId: 1, ...c.client(0, 60) });
    move(c, 0, 30);
    near(out(), 0, 45);
    // KE14: the committed tension (1.5) does not enter; (0,30) gives 30 / 40 = 0.75 whatever came before.
    expect(panel()).toContain("tension 0.750");
  });
});

describe("refused drags and cancel revert the preview", () => {
  it("a drop on the knot itself (chain error) shows the committed geometry mid-drag, and the alert on release", () => {
    const c = setup();
    select(c, 0);
    const o0 = outlineD(c.svg);
    begin(c);
    move(c, 0, 30);
    expect(outlineD(c.svg)).not.toBe(o0);
    move(c, 0, 0);
    near(out(), 30, 0);
    expect(outlineD(c.svg)).toBe(o0);
    release(c, 0, 0);
    expect(alerts()).toHaveLength(1);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    near(out(), 30, 0);
  });

  it("a drag that would add a new error shows the committed geometry and the alert on release; nothing is recorded", () => {
    const c = setup({ extra: { when: (t) => t !== SRC, diag: { severity: "error", message: "glyph C: knot a width must be positive" } } });
    select(c, 0);
    const o0 = outlineD(c.svg);
    begin(c);
    move(c, 0, 60);
    near(out(), 30, 0);
    expect(outlineD(c.svg)).toBe(o0);
    release(c, 0, 60);
    expect(alerts().map((a) => a.textContent).join(" ")).toContain("glyph C: knot a width must be positive");
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });

  it("pointercancel reverts the preview and records nothing, and a later pointerup commits nothing", () => {
    const c = setup();
    select(c, 0);
    const o0 = outlineD(c.svg), s0 = skeletonD(c.svg);
    begin(c);
    move(c, 0, 60);
    expect(outlineD(c.svg)).not.toBe(o0);
    fireEvent.pointerCancel(c.svg, { pointerId: 1 });
    near(out(), 30, 0);
    expect(outlineD(c.svg)).toBe(o0);
    expect(skeletonD(c.svg)).toBe(s0);
    expect(status()).toBe("Saved");
    expect(panel()).toContain("dir 0.00");
    release(c, 0, 60);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });

  it("after a cancel a new drag works as usual", () => {
    const c = setup();
    begin(c);
    move(c, 0, 60);
    fireEvent.pointerCancel(c.svg, { pointerId: 1 });
    fireEvent.pointerDown(out(), { pointerId: 1, ...c.client(30, 0) });
    move(c, 0, 60);
    release(c, 0, 60);
    expect(knots(lastText(c.inspectSource.mock))[0]!.dir).toBe(90);
  });
});

describe("a drag that snaps back shows no change", () => {
  // Angle 5, length 36: raw dir 5 -> 0 (step 15); fallback tension 36 * 0.5 / 35.901 = 0.5014 -> 0.5. Equal to the current values.
  it("the drawing stays as committed during the drag, and release records nothing", () => {
    const c = setup();
    select(c, 0);
    const o0 = outlineD(c.svg), s0 = skeletonD(c.svg);
    begin(c);
    move(c, ...polar(5, 36));
    expect(outlineD(c.svg)).toBe(o0);
    expect(skeletonD(c.svg)).toBe(s0);
    near(out(), 30, 0);
    expect(panel()).toContain("dir 0.00");
    expect(panel()).toContain("tension 0.500");
    release(c, ...polar(5, 36));
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(alerts()).toHaveLength(0);
  });
});

describe("no text selection", () => {
  // jsdom may not resolve user-select from a stylesheet, so look at the element, its inline style and its ancestors up to the canvas.
  const none = (el: Element | null, stop: Element | null): boolean => {
    for (let e = el; e; e = e.parentElement) {
      const cs = getComputedStyle(e) as CSSStyleDeclaration & { webkitUserSelect?: string };
      const inline = (e as HTMLElement).style as CSSStyleDeclaration & { webkitUserSelect?: string };
      if ([cs.userSelect, cs.webkitUserSelect, inline.userSelect, inline.webkitUserSelect].includes("none") || /user-select:\s*none/.test(e.getAttribute("style") ?? "")) return true;
      if (e === stop) break;
    }
    return false;
  };

  it("the edit canvas is user-select: none, and so is its drawing", () => {
    const c = setup();
    const canvas = screen.getByTestId("edit-canvas");
    expect(none(canvas, canvas)).toBe(true);
    expect(none(c.svg, canvas)).toBe(true);
  });

  it("the labels inside the edit canvas are not selectable", () => {
    const c = setup();
    const canvas = screen.getByTestId("edit-canvas");
    const label = c.svg.querySelector("text");
    if (label) expect(none(label, canvas)).toBe(true);
  });
});
