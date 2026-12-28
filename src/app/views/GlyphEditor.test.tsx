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
    instances: [{ id: "s1", part: "spline", kind: "stroke", closed: false, params: {}, tension: 0.5, knots, ports: [], outline: [sq("s1.0")], bbox: bb, pointCount: 6, segmentTypes: [["line"]] }],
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

describe("GlyphEditor: canvas and active knot", () => {
  it("draws the svg named '<glyph> <master>' inside edit-canvas, with one dot per knot and nothing active", () => {
    setup();
    const canvas = screen.getByTestId("edit-canvas");
    expect(within(canvas).getByRole("img", { name: "C regular" })).toBeTruthy();
    for (const i of [0, 1, 2, 3]) expect(knot(i).getAttribute("data-active")).toBe("false");
    expect(hIn()).toBeNull();
    expect(hOut()).toBeNull();
  });

  it("with nothing active the panel shows the hint to select a knot", () => {
    setup();
    expect(screen.getByTestId("edit-panel").textContent).toContain("Select a knot to edit its handles.");
    expect(screen.queryByTestId("edit-panel-knot")).toBeNull();
  });

  it("a click on a dot makes it active (data-active=true) and only that one", () => {
    const c = setup();
    select(c, 1);
    expect(knot(1).getAttribute("data-active")).toBe("true");
    expect(activeCount()).toBe(1);
  });

  it("selecting another knot moves the active mark: only one knot is ever active", () => {
    const c = setup();
    select(c, 1);
    select(c, 2);
    expect(knot(2).getAttribute("data-active")).toBe("true");
    expect(knot(1).getAttribute("data-active")).toBe("false");
    expect(activeCount()).toBe(1);
  });

  it("clicking the active dot again clears it", () => {
    const c = setup();
    select(c, 1);
    select(c, 1);
    expect(activeCount()).toBe(0);
    expect(hIn()).toBeNull();
  });

  it("clicking an empty part of the svg clears the active knot", () => {
    const c = setup();
    select(c, 1);
    clickEmpty(c);
    expect(activeCount()).toBe(0);
    expect(screen.getByTestId("edit-panel").textContent).toContain("Select a knot to edit its handles.");
  });

  it("a click changes no text: nothing is dirty and no save is possible", () => {
    const c = setup();
    select(c, 1);
    expect(status()).toBe("Saved");
    expect(off(btn("Save"))).toBe(true);
    expect(off(btn("Undo"))).toBe(true);
  });
});

describe("GlyphEditor: handles", () => {
  it("only the active knot shows handles: a middle knot shows both", () => {
    const c = setup();
    select(c, 1);
    expect(hIn()).toBeTruthy();
    expect(hOut()).toBeTruthy();
    expect(screen.queryAllByTestId("edit-handle-in")).toHaveLength(1);
    expect(screen.queryAllByTestId("edit-handle-out")).toHaveLength(1);
  });

  it("the first knot has only an out handle, the last only an in handle (a missing handle is not drawn)", () => {
    const c = setup();
    select(c, 0);
    expect(hIn()).toBeNull();
    expect(hOut()).toBeTruthy();
    select(c, 3);
    expect(hIn()).toBeTruthy();
    expect(hOut()).toBeNull();
  });

  it("the handles sit at the inspected handle positions (b out at 130,40; in at 70,40)", () => {
    const c = setup();
    select(c, 1);
    expect(num(hOut()!, "cx")).toBeCloseTo(130, 1);
    expect(num(hOut()!, "cy")).toBeCloseTo(40, 1);
    expect(num(hIn()!, "cx")).toBeCloseTo(70, 1);
    expect(num(hIn()!, "cy")).toBeCloseTo(40, 1);
  });

  it("a line joins each handle to its knot", () => {
    const c = setup();
    select(c, 1);
    const lines = Array.from(c.svg.querySelectorAll("line")).filter((l) => {
      const ends = [[num(l, "x1"), num(l, "y1")], [num(l, "x2"), num(l, "y2")]];
      return ends.some(([x, y]) => Math.abs(x! - 100) < 0.5 && Math.abs(y! - 40) < 0.5);
    });
    expect(lines.length).toBeGreaterThanOrEqual(2);
  });

  it("no handles are drawn once the active knot is cleared", () => {
    const c = setup();
    select(c, 1);
    clickEmpty(c);
    expect(hIn()).toBeNull();
    expect(hOut()).toBeNull();
  });
});

describe("GlyphEditor: dragging a handle", () => {
  // Owner rulings (always snapped, live schematic): the dot follows the SNAPPED result, not the raw pointer.
  // Drop (10,40) from knot a (0,0): angle atan2(40,10) = 75.96 -> 75 (step 15). KE14: the segment a -> b (100,40); b's din = 0, so the
  // tangent lines are y = 0 + t sin(75.96) and y = 40; the drop is ON y = 40, so M is the drop point itself and t = L = sqrt(1700) = 41.23;
  // tension = L / t = 1 exactly (uncapped: L < d = 107.7). The fake draws a handle 60 * tension = 60 long: (60 cos 75, 60 sin 75) = (15.53, 57.96).
  it("while dragging, the handle dot follows the snapped result", () => {
    const c = setup();
    select(c, 0);
    const h = hOut()!;
    fireEvent.pointerDown(h, { pointerId: 1, ...c.client(30, 0) });
    fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(10, 40) });
    expect(num(hOut()!, "cx")).toBeCloseTo(15.53, 1);
    expect(num(hOut()!, "cy")).toBeCloseTo(57.96, 1);
  });

  it("nothing is recorded until release", () => {
    const c = setup();
    select(c, 0);
    fireEvent.pointerDown(hOut()!, { pointerId: 1, ...c.client(30, 0) });
    fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(0, 60) });
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });

  // Hand arithmetic (KE14): knot a at (0,0) dragged to (0,60): angle 90 degrees, L = 60. Segment a -> b (100,40), b's din = 0:
  // the lines x = 0 and y = 40 meet at M = (0,40), t = 40 (s = 100 > 0). tension = L / t = 60 / 40 = 1.5 (L < d = 107.7, uncapped).
  it("dragging a's out handle from (30,0) to (0,60) writes dir 90 and tension 1.5 to that knot only", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    const t = lastText(c.inspectSource.mock);
    const ks = knots(t);
    expect(ks[0]!.dir).toBe(90);
    expect(ks[0]!.tension).toBe(1.5);
    expect(ks[0]!.name).toBe("a");
    expect(ks.slice(1)).toEqual(knots(SRC).slice(1));
    expect(status()).toBe("Unsaved changes");
  });

  it("the drawing follows the new text: a's out handle is now at (0, 60 * tension 1.5) = (0,90) in the fake's drawing", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    expect(num(hOut()!, "cx")).toBeCloseTo(0, 1);
    expect(num(hOut()!, "cy")).toBeCloseTo(90, 1);
  });

  // KE14 fallback. b's in handle dropped at (100,100): K = b (100,40), L = 60, in-side angle = angle of (b - to) = (0,-60) = 270, so din = 270.
  // Segment a -> b: a's dout = 0. Lines: y = 0 (from a) and x = 100 (from b, going down): they meet at (100,0), which is s = -40 behind b
  // (s < 0), so the segment is in the fallback. d = |(100,40)| = sqrt(11600) = 107.703, d/3 = 35.901, S = 0.5:
  // tension = L * S / (d/3) = 60 * 0.5 / 35.901 = 0.8356 -> 0.836; snap (0.05): 16.72 steps -> 17 -> 0.85.
  it("dragging b's in handle from (70,40) to (100,100) writes dir 270 and tension 0.85 (fallback, then snapped)", () => {
    const c = setup();
    edit(c, 1, "in", 100, 100);
    const b = knots(lastText(c.inspectSource.mock))[1]!;
    expect(b.dir).toBe(270);
    expect(b.tension).toBe(0.85);
  });

  // KE14 fallback. b's out handle dropped at (115,40): L = 15, direction 0. Segment b -> c (150,80), c's din = stem_dir = 0: the tangents
  // are parallel, so the fallback. d = |(50,40)| = 64.031, d/3 = 21.344, S = 0.5: tension = 15 * 0.5 / 21.344 = 0.3514 -> 0.351;
  // snap: 7.02 steps -> 7 -> 0.35. (The old ratio rule gave 0.25.)
  it("pulling b's out handle along its direction from (130,40) to (115,40) writes tension 0.35 and keeps dir 0", () => {
    const c = setup();
    edit(c, 1, "out", 115, 40);
    const b = knots(lastText(c.inspectSource.mock))[1]!;
    expect(b.dir).toBe(0);
    expect(b.tension).toBe(0.35);
  });

  // KE14 capped. c (150,80) out handle dropped at (210,80): L = 60, direction 0 (= stem_dir, so dir is not rewritten). Segment c -> d (200,100),
  // d's din = 45: y = 80 meets the line through d at 45 degrees at s = 20/sin 45 = 28.284 -> M = (200 - 20, 80) = (180,80), t = 30.
  // d = |(50,20)| = 53.852, and L = 60 >= d, so the handle is capped: the smallest tension reaching d is d / t = 53.852 / 30 = 1.7951 -> 1.795;
  // capped snaps UP (KE18): 35.9 steps -> 36 -> 1.8. (The old ratio rule gave 1.)
  it("a knot without its own tension gets one written (c out handle to (210,80), past the cap: dir stays stem_dir, tension 1.8)", () => {
    const c = setup();
    edit(c, 2, "out", 210, 80);
    const k = knots(lastText(c.inspectSource.mock))[2]!;
    expect(k.dir).toBe("stem_dir");
    expect(k.tension).toBe(1.8);
  });

  it("a press and release at the same place changes nothing (no edit, no alert, not dirty)", () => {
    const c = setup();
    select(c, 1);
    const from = c.client(130, 40);
    fireEvent.pointerDown(hOut()!, { pointerId: 1, ...from });
    fireEvent.pointerUp(c.svg, { pointerId: 1, ...from });
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(alerts()).toHaveLength(0);
    expect(c.inspectSource.mock.calls.every(([t]) => t === SRC)).toBe(true);
  });

  it("a drag that ends where it began (moves away, comes back) changes nothing", () => {
    const c = setup();
    select(c, 1);
    fireEvent.pointerDown(hOut()!, { pointerId: 1, ...c.client(130, 40) });
    fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(160, 70) });
    // KE14: the fake draws the handle at (130,40), but under the real rule the point that gives b.out its current dir 0 and tension 0.5 is
    // the fallback point (b -> c, parallel tangents): L = 0.5 * (d/3) / S = 21.344 (d = 64.031), i.e. (121.34, 40). Dropping back there changes nothing.
    fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(121.34, 40) });
    fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(121.34, 40) });
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });

  it("dropping the handle on its own knot shows an error alert and records nothing", () => {
    const c = setup();
    edit(c, 0, "out", 0, 0);
    expect(alerts()).toHaveLength(1);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });
});

describe("GlyphEditor: errors and refusal", () => {
  it("a locked dir (c dir is stem_dir) shows an alert with the reason and records nothing", () => {
    const c = setup();
    edit(c, 2, "out", 150, 140);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]!.textContent).toContain("dir is `stem_dir`, not a plain number. Locked. Edit it in the YAML.");
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });

  it("a locked tension (d tension is round_tension) shows an alert and records nothing", () => {
    const c = setup();
    // d in handle (175.39,75.39) dragged to (170,70): same 45 degree direction but a longer handle, so the tension would change.
    edit(c, 3, "in", 170, 70);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]!.textContent).toContain("tension is `round_tension`, not a plain number. Locked. Edit it in the YAML.");
    expect(status()).toBe("Saved");
  });

  it("a later successful edit clears the alert", () => {
    const c = setup();
    edit(c, 2, "out", 150, 140);
    expect(alerts()).toHaveLength(1);
    edit(c, 0, "out", 0, 60);
    expect(alerts()).toHaveLength(0);
  });

  it("an edit whose text makes the glyph report a new error is refused: the message is shown, nothing is recorded", () => {
    const c = setup({ extra: { when: (t) => t !== SRC, diag: { severity: "error", message: "glyph C: knot a width must be positive" } } });
    edit(c, 0, "out", 0, 60);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]!.textContent).toContain("glyph C: knot a width must be positive");
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });

  it("an error the current text already has does not refuse the edit", () => {
    const c = setup({ extra: { when: () => true, diag: { severity: "error", message: "glyph C: already broken" } } });
    edit(c, 0, "out", 0, 60);
    // Parity ruling: with Diagnostics on, a glyph that has an error shows the view page's "This glyph has errors" alert. That is not a refusal:
    // no other alert may appear, and the edit is recorded.
    expect(alerts().filter((a) => !/This glyph has errors/.test(a.textContent ?? ""))).toHaveLength(0);
    expect(status()).toBe("Unsaved changes");
    expect(off(btn("Undo"))).toBe(false);
  });

  it("a new warning does not refuse the edit", () => {
    const c = setup({ extra: { when: (t) => t !== SRC, diag: { severity: "warning", message: "glyph C: just a warning" } } });
    edit(c, 0, "out", 0, 60);
    expect(alerts()).toHaveLength(0);
    expect(status()).toBe("Unsaved changes");
  });
});

describe("GlyphEditor: undo, redo, save", () => {
  it("at the start Undo, Redo and Save are disabled, Back to glyph is enabled, status is Saved", () => {
    setup();
    expect(off(btn("Undo"))).toBe(true);
    expect(off(btn("Redo"))).toBe(true);
    expect(off(btn("Save"))).toBe(true);
    expect(off(btn("Back to glyph"))).toBe(false);
    expect(status()).toBe("Saved");
  });

  it("after an edit Undo and Save are enabled, Redo is not, status is Unsaved changes", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    expect(off(btn("Undo"))).toBe(false);
    expect(off(btn("Save"))).toBe(false);
    expect(off(btn("Redo"))).toBe(true);
    expect(status()).toBe("Unsaved changes");
  });

  it("Undo restores the saved text (the drawing is inspected from it), enables Redo, and is clean again", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    fireEvent.click(btn("Undo"));
    expect(lastText(c.inspectSource.mock)).toBe(SRC);
    expect(off(btn("Redo"))).toBe(false);
    expect(off(btn("Undo"))).toBe(true);
    expect(status()).toBe("Saved");
    expect(off(btn("Save"))).toBe(true);
  });

  it("Redo brings the edit back", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    fireEvent.click(btn("Undo"));
    fireEvent.click(btn("Redo"));
    expect(knots(lastText(c.inspectSource.mock))[0]!.dir).toBe(90);
    expect(status()).toBe("Unsaved changes");
    expect(off(btn("Redo"))).toBe(true);
  });

  it("Ctrl+Z undoes, Ctrl+Y redoes", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    fireEvent.keyDown(screen.getByTestId("edit-canvas"), { key: "z", ctrlKey: true });
    expect(status()).toBe("Saved");
    fireEvent.keyDown(screen.getByTestId("edit-canvas"), { key: "y", ctrlKey: true });
    expect(status()).toBe("Unsaved changes");
  });

  it("Ctrl+Shift+Z redoes", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    fireEvent.click(btn("Undo"));
    fireEvent.keyDown(screen.getByTestId("edit-canvas"), { key: "Z", ctrlKey: true, shiftKey: true });
    expect(status()).toBe("Unsaved changes");
  });

  it("a new edit after an undo drops the redo", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    fireEvent.click(btn("Undo"));
    edit(c, 1, "out", 115, 40);
    expect(off(btn("Redo"))).toBe(true);
  });

  it("two edits undo one at a time", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    edit(c, 1, "out", 115, 40);
    fireEvent.click(btn("Undo"));
    const ks = knots(lastText(c.inspectSource.mock));
    expect(ks[0]!.dir).toBe(90);
    expect(ks[1]).toEqual(knots(SRC)[1]);
    expect(status()).toBe("Unsaved changes");
  });

  it("Save calls save once with the present text, then the status is Saved and Save is disabled again", async () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    const present = lastText(c.inspectSource.mock);
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(c.save).toHaveBeenCalledTimes(1);
    expect(c.save).toHaveBeenCalledWith(present);
    expect(off(btn("Save"))).toBe(true);
  });

  it("after a Save, Undo still works and makes it dirty again (the saved point is the new baseline)", async () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(status()).toBe("Saved"));
    fireEvent.click(btn("Undo"));
    expect(status()).toBe("Unsaved changes");
  });

  it("a failed save shows every error in an alert and stays dirty", async () => {
    const c = setup({ save: async () => ({ ok: false, errors: ["glyphs/C_.yaml: disk full", "second problem"] }) });
    edit(c, 0, "out", 0, 60);
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(alerts()).toHaveLength(1));
    expect(alerts()[0]!.textContent).toContain("glyphs/C_.yaml: disk full");
    expect(alerts()[0]!.textContent).toContain("second problem");
    expect(status()).toBe("Unsaved changes");
    expect(off(btn("Save"))).toBe(false);
  });

  it("the active knot survives an undo when it still exists", () => {
    const c = setup();
    edit(c, 1, "in", 100, 100);
    expect(knot(1).getAttribute("data-active")).toBe("true");
    fireEvent.click(btn("Undo"));
    expect(knot(1).getAttribute("data-active")).toBe("true");
    expect(hIn()).toBeTruthy();
  });
});

describe("GlyphEditor: leaving", () => {
  it("Back to glyph with a clean history calls onClose at once", () => {
    const c = setup();
    fireEvent.click(btn("Back to glyph"));
    expect(c.onClose).toHaveBeenCalledTimes(1);
    expect(alerts()).toHaveLength(0);
  });

  it("Back to glyph when dirty does not close; it warns with Discard changes and Keep editing", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    fireEvent.click(btn("Back to glyph"));
    expect(c.onClose).not.toHaveBeenCalled();
    expect(screen.getByText("You have unsaved changes.")).toBeTruthy();
    expect(btn("Discard changes")).toBeTruthy();
    expect(btn("Keep editing")).toBeTruthy();
  });

  it("Discard changes closes", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    fireEvent.click(btn("Back to glyph"));
    fireEvent.click(btn("Discard changes"));
    expect(c.onClose).toHaveBeenCalledTimes(1);
    expect(c.save).not.toHaveBeenCalled();
  });

  it("Keep editing hides the warning and does not close", async () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    fireEvent.click(btn("Back to glyph"));
    fireEvent.click(btn("Keep editing"));
    await waitFor(() => expect(screen.queryByText("You have unsaved changes.")).toBeNull());
    expect(c.onClose).not.toHaveBeenCalled();
    expect(status()).toBe("Unsaved changes");
  });

  it("no warning is shown before Back to glyph is pressed", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    expect(screen.queryByText("You have unsaved changes.")).toBeNull();
  });

  it("after Save the history is clean again, so Back to glyph closes at once", async () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(status()).toBe("Saved"));
    fireEvent.click(btn("Back to glyph"));
    expect(c.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("GlyphEditor: side panel", () => {
  it("shows '<instance> / <knot name>' with dir (2 decimals) and tension (3 decimals) of the active knot", () => {
    const c = setup();
    select(c, 0);
    const p = screen.getByTestId("edit-panel-knot").textContent!;
    expect(p).toContain("s1 / a");
    expect(p).toContain("dir 0.00");
    expect(p).toContain("tension 0.500");
  });

  it("uses the knot's own tension, resolved: d shows dir 45.00 and tension 0.580", () => {
    const c = setup();
    select(c, 3);
    const p = screen.getByTestId("edit-panel-knot").textContent!;
    expect(p).toContain("s1 / d");
    expect(p).toContain("dir 45.00");
    expect(p).toContain("tension 0.580");
  });

  it("a knot without its own tension shows the stroke's: c shows tension 0.500", () => {
    const c = setup();
    select(c, 2);
    expect(screen.getByTestId("edit-panel-knot").textContent).toContain("tension 0.500");
  });

  it("the numbers follow an edit: after a's out handle goes to (0,60) the panel reads dir 90.00 and tension 1.500", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    const p = screen.getByTestId("edit-panel-knot").textContent!;
    expect(p).toContain("dir 90.00");
    expect(p).toContain("tension 1.500");
  });

  it("an unnamed knot is shown by its index", () => {
    const src = SRC.replace("{ name: a, at: [0, 0]", "{ at: [0, 0]");
    const c = setup({ source: src });
    select(c, 0);
    expect(screen.getByTestId("edit-panel-knot").textContent).toContain("s1 / 0");
  });

  it("shows the drag hint while a knot is active", () => {
    const c = setup();
    select(c, 0);
    expect(screen.getByTestId("edit-panel").textContent).toContain("Drag a handle to rotate it and scale its length.");
  });

  it("clearing the active knot brings back the select hint", () => {
    const c = setup();
    select(c, 0);
    clickEmpty(c);
    expect(screen.queryByTestId("edit-panel-knot")).toBeNull();
    expect(screen.getByTestId("edit-panel").textContent).toContain("Select a knot to edit its handles.");
  });
});

describe("GlyphEditor: masters", () => {
  const group = () => ["group", "radiogroup", "toolbar"].map((r) => screen.queryAllByRole(r, { name: /^master$/i })[0]).find(Boolean);

  it("with one master there is no Master group", () => {
    setup();
    expect(group()).toBeUndefined();
  });

  it("with several masters a Master group switches the drawing and re-inspects that master", () => {
    const c = setup({ masters: ["regular", "bold"] });
    expect(group()).toBeTruthy();
    const item = ["radio", "button"].map((r) => within(group()!).queryAllByRole(r, { name: "bold" })[0]).find(Boolean)!;
    fireEvent.click(item);
    expect(screen.getByRole("img", { name: "C bold" })).toBeTruthy();
    expect(c.inspectSource.mock.calls[c.inspectSource.mock.calls.length - 1]![1]).toBe("bold");
  });

  it("the same history applies to every master: an edit made in regular is still undoable in bold", () => {
    const c = setup({ masters: ["regular", "bold"] });
    edit(c, 0, "out", 0, 60);
    const item = ["radio", "button"].map((r) => within(group()!).queryAllByRole(r, { name: "bold" })[0]).find(Boolean)!;
    fireEvent.click(item);
    expect(status()).toBe("Unsaved changes");
    expect(off(btn("Undo"))).toBe(false);
    const last = c.inspectSource.mock.calls[c.inspectSource.mock.calls.length - 1]!;
    expect(knots(last[0])[0]!.dir).toBe(90);
    expect(last[1]).toBe("bold");
  });
});
