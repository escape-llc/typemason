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


/*
 * Contract: issue #122 "Contract: snapping for handle drags". Fixture and harness as GlyphEditor.test.tsx: knot a at (0,0), dir 0,
 * tension 0.5, out handle at (30,0) (the fake draws a handle 60 * tension long). Dragging that handle to the point at angle T and
 * distance L gives raw dir T and a raw tension from the real segment a -> b (100,40), b din 0 (KE14, hand derived at each test). Snapping: nearest multiple of the angle step (default 15)
 * and of 0.05, ties half up, never a tension below 0.05.
 */
const toXY = (angle: number, len: number): [number, number] => [len * Math.cos((angle * Math.PI) / 180), len * Math.sin((angle * Math.PI) / 180)];
const stepGroup = () => screen.getByTestId("edit-angle-step");
const stepItem = (n: number) => ["radio", "button"].map((r) => within(stepGroup()).queryAllByRole(r, { name: String(n) })[0]).find(Boolean)!;
const isOn = (el: Element) => el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-pressed") === "true" || (el as HTMLInputElement).checked === true || el.getAttribute("data-pressed") !== null || el.getAttribute("data-state") === "on" || el.getAttribute("data-checked") !== null;
const A = () => knots(SRC)[0]!;

describe("GlyphEditor snapping: the angle step picker", () => {
  it("is a ToggleGroup named 'Angle step' (data-testid edit-angle-step) with the options 5, 15, 45", () => {
    setup();
    const g = screen.getByRole(["group", "radiogroup", "toolbar"].find((r) => screen.queryAllByRole(r, { name: /^angle step$/i }).length > 0) ?? "group", { name: /^angle step$/i });
    expect(g).toBeTruthy();
    expect(stepGroup()).toBeTruthy();
    for (const n of [5, 15, 45]) expect(stepItem(n), String(n)).toBeTruthy();
    expect(["radio", "button"].flatMap((r) => within(stepGroup()).queryAllByRole(r)).length).toBe(3);
  });

  it("15 is selected by default", () => {
    setup();
    expect(isOn(stepItem(15))).toBe(true);
    expect(isOn(stepItem(5))).toBe(false);
    expect(isOn(stepItem(45))).toBe(false);
  });

  it("choosing 45 selects it", () => {
    setup();
    fireEvent.click(stepItem(45));
    expect(isOn(stepItem(45))).toBe(true);
    expect(isOn(stepItem(15))).toBe(false);
  });

  it("changing the step does not dirty the document or rewrite text", () => {
    const c = setup();
    const calls = c.inspectSource.mock.calls.length;
    fireEvent.click(stepItem(45));
    fireEvent.click(stepItem(5));
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(off(btn("Save"))).toBe(true);
    expect(c.inspectSource.mock.calls.slice(calls).every(([t]) => t === SRC)).toBe(true);
    expect(c.inspectSource.mock.calls.every(([t]) => t === SRC)).toBe(true);
  });

  it("the picker is also there with a knot active and keeps its value when the active knot changes", () => {
    const c = setup();
    fireEvent.click(stepItem(5));
    select(c, 0);
    select(c, 1);
    expect(isOn(stepItem(5))).toBe(true);
  });
});

describe("GlyphEditor snapping: the panel shows the steps", () => {
  it("with a knot active it shows 'step 15' and 'step 0.05'", () => {
    const c = setup();
    select(c, 0);
    const t = screen.getByTestId("edit-panel").textContent!;
    expect(t).toContain("step 15");
    expect(t).toContain("step 0.05");
  });

  it("the angle step text follows the picker: 45, then 5", () => {
    const c = setup();
    select(c, 0);
    fireEvent.click(stepItem(45));
    let t = screen.getByTestId("edit-panel").textContent!;
    expect(t).toContain("step 45");
    expect(t).not.toContain("step 15");
    expect(t).toContain("step 0.05");
    fireEvent.click(stepItem(5));
    t = screen.getByTestId("edit-panel").textContent!;
    expect(t).toContain("step 5");
    expect(t).not.toContain("step 45");
    expect(t).toContain("step 0.05");
  });
});

describe("GlyphEditor snapping: a handle drag lands on the step grid", () => {
  // Raw: angle 20, length 35 -> dir 20. KE14: the line y = 40 meets the 20 degree line at t = 40 / sin 20 = 116.95, s = 100 - 116.95 cos 20 = -9.9 < 0,
  // so the fallback: d/3 = sqrt(11600) / 3 = 35.901, tension = 35 * 0.5 / 35.901 = 0.4875 -> 0.487 -> 9.74 steps -> 10 -> 0.5.
  // Step 15: 20/15 = 1.33 -> 1 -> 15.
  it("default step 15: a drag to angle 20, length 35 writes dir 15 and tension 0.5", () => {
    const c = setup();
    select(c, 0);
    dragTo(c, screen.getByTestId("edit-handle-out"), ...toXY(20, 35));
    const a = knots(lastText(c.inspectSource.mock))[0]!;
    expect(a.dir).toBe(15);
    expect(a.tension).toBe(0.5);
    expect(status()).toBe("Unsaved changes");
  });

  // Step 5: 22/5 = 4.4 -> 4 -> 20. Length 30 -> tension stays 0.5.
  it("step 5: angle 22 snaps to 20", () => {
    const c = setup();
    fireEvent.click(stepItem(5));
    edit(c, 0, "out", ...toXY(22, 30));
    expect(knots(lastText(c.inspectSource.mock))[0]!.dir).toBe(20);
  });

  // Step 5: 23/5 = 4.6 -> 5 -> 25.
  it("step 5: angle 23 snaps to 25", () => {
    const c = setup();
    fireEvent.click(stepItem(5));
    edit(c, 0, "out", ...toXY(23, 30));
    expect(knots(lastText(c.inspectSource.mock))[0]!.dir).toBe(25);
  });

  // Step 45: 30/45 = 0.67 -> 1 -> 45. KE14: at 30 degrees t = 40 / sin 30 = 80, s = 100 - 80 cos 30 = 30.7 > 0 (they meet); length 40: tension 40 / 80 = 0.5.
  it("step 45: angle 30 snaps to 45", () => {
    const c = setup();
    fireEvent.click(stepItem(45));
    edit(c, 0, "out", ...toXY(30, 40));
    const a = knots(lastText(c.inspectSource.mock))[0]!;
    expect(a.dir).toBe(45);
    expect(a.tension).toBe(0.5);
  });

  it("the step is read at release time: pick 45 after selecting the knot, then drag to angle 30 gives 45, not 30 or 15", () => {
    const c = setup();
    select(c, 0);
    fireEvent.click(stepItem(45));
    dragTo(c, screen.getByTestId("edit-handle-out"), ...toXY(30, 30));
    expect(knots(lastText(c.inspectSource.mock))[0]!.dir).toBe(45);
  });

  // Raw (KE14): angle 0 is parallel to b din 0, so the fallback: tension 0.6 * 0.5 / 35.901 = 0.0084 -> 0.008, floored at one step 0.05. Angle 0 stays 0.
  it("a tiny handle (length 0.6) never gets tension 0: it is 0.05", () => {
    const c = setup();
    edit(c, 0, "out", 0.6, 0);
    const a = knots(lastText(c.inspectSource.mock))[0]!;
    expect(a.tension).toBe(0.05);
    expect(a.dir).toBe(0);
  });

  it("an in handle snaps too: b in handle dropped at in-side angle 100 snaps to 105, length 30 gives tension 0.75", () => {
    const c = setup();
    // In handle: dir is the angle of (knot - handle). Drop the handle at b + 30 * (cos(280), sin(280)) so the in-side angle is 280 - 180 = 100.
    // 100/15 = 6.67 -> 7 -> 105. KE14: din = 100, a dout = 0: the y = 0 line meets b - s * unit(100) at s = 40 / sin 100 = 40.617 (t = 107.05, both > 0),
    // K = b so the distance is 40.617; tension = 30 / 40.617 = 0.7386 -> 0.739 -> 14.78 steps -> 15 -> 0.75.
    const [dx, dy] = toXY(280, 30);
    edit(c, 1, "in", 100 + dx, 40 + dy);
    const b = knots(lastText(c.inspectSource.mock))[1]!;
    expect(b.dir).toBe(105);
    expect(b.tension).toBe(0.75);
  });

  it("a drag near 360 wraps to 0 and a result of 0 is still ok: angle 352.6 (step 15) -> 23.5 steps rounds to 24 -> 360 -> dir 0", () => {
    const c = setup();
    // a is dir 0 already, so first move it to 90 (tension 1.5, KE14: M = (0,40), t = 40, 60 / 40), then drag it back round to 352.6.
    // KE14 for 352.6: the line y = 40 is behind a (t = 40 / sin 352.6 < 0), so the fallback: tension = 60 * 0.5 / 35.901 = 0.8356 -> 0.836 -> 16.72 steps -> 17 -> 0.85.
    edit(c, 0, "out", 0, 60); // dir 90, tension 1.5 (all snap-neutral)
    const h = screen.getByTestId("edit-handle-out");
    dragTo(c, h, ...toXY(352.6, 60));
    const a = knots(lastText(c.inspectSource.mock))[0]!;
    expect(a.dir).toBe(0);
    expect(a.tension).toBe(0.85);
  });

  it("an exact multiple is unchanged by snapping (the existing example: out handle to (0,60) is dir 90, tension 1.5)", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60);
    const a = knots(lastText(c.inspectSource.mock))[0]!;
    expect(a.dir).toBe(90);
    expect(a.tension).toBe(1.5);
  });
});

describe("GlyphEditor snapping: a drag whose snapped result equals the current value records nothing", () => {
  // Raw: angle 5, length 36 -> dir 5 -> 5/15 = 0.33 -> 0 (the current dir); KE14 fallback (the y = 40 line is far ahead, s < 0): tension 36 * 0.5 / 35.901 = 0.5014 -> 0.501 -> 10.02 steps -> 10 -> 0.5 (the current tension).
  it("angle 5, length 36 snaps back to dir 0, tension 0.5: stays clean, Undo disabled, text unchanged, no alert", () => {
    const c = setup();
    select(c, 0);
    dragTo(c, screen.getByTestId("edit-handle-out"), ...toXY(5, 36));
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(off(btn("Save"))).toBe(true);
    expect(alerts()).toHaveLength(0);
    expect(c.inspectSource.mock.calls.every(([t]) => t === SRC)).toBe(true);
    expect(knots(SRC)[0]).toEqual(A());
  });

  it("the handle goes back to its drawn place (30, 0) after such a drag", () => {
    const c = setup();
    select(c, 0);
    dragTo(c, screen.getByTestId("edit-handle-out"), ...toXY(5, 36));
    expect(num(screen.getByTestId("edit-handle-out"), "cx")).toBeCloseTo(30, 1);
    expect(num(screen.getByTestId("edit-handle-out"), "cy")).toBeCloseTo(0, 1);
  });

  it("the same drag with step 5 is a real change (5 is a multiple of 5): dir 5 is written", () => {
    const c = setup();
    fireEvent.click(stepItem(5));
    edit(c, 0, "out", ...toXY(5, 36));
    expect(status()).toBe("Unsaved changes");
    expect(knots(lastText(c.inspectSource.mock))[0]!.dir).toBe(5);
  });

  it("after an edit, dragging to something that snaps to the new current value again records nothing more (one Undo returns to the saved text)", () => {
    const c = setup();
    edit(c, 0, "out", 0, 60); // dir 90, tension 1.5
    dragTo(c, screen.getByTestId("edit-handle-out"), ...toXY(92, 61)); // 92 -> 90; see below
    // KE14 at 92 degrees: t = 40 / sin 92 = 40.024, s = 100 - 40.024 * cos 92 = 101.4 > 0 (they meet); tension = 61 / 40.024 = 1.524 -> 30.48 steps -> 30 -> 1.5. dir 92 -> 90.
    fireEvent.click(btn("Undo"));
    expect(lastText(c.inspectSource.mock)).toBe(SRC);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });
});
