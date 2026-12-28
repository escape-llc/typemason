import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { parse } from "yaml";
import { ToolcribProvider } from "#toolcrib";
import { GlyphEditor } from "./GlyphEditor.tsx";

/*
 * Independent tests for issue #140 (editor part), law KE19. Written from the issue's contract and docs/LAWS.md, without reading GlyphEditor.
 * Harness and fake inspector copied from GlyphEditor.unlock.test.tsx (the fake draws a handle 60 * tension * scale long along its direction;
 * only the knots' positions, dirs, tensions and in/out matter for the tension a drag finds). Expected numbers are hand arithmetic (KE14, KE15, KE18).
 *
 * Geometry (stroke tension 0.5, open):
 *   a (0,0) dir 0 | b (100,40) dir 45, in turn -45 (din 0), out turn 45 scale 2 | c (150,80) dir 0 | e (200,80) dir 90 | d (200,150) dir 90
 *   a.out dropped at (0,60):  M = (0,40), t = 40, L = 60 < d(a,b) = 107.703: tension 1.5, not capped.
 *   a.out dropped at (0,120): L = 120 >= d: capped, smallest tension d / t = 107.703 / 40 = 2.6926 -> 2.693, snapped UP (KE18) 53.86 steps -> 54 -> 2.7.
 *   b.out (locked) dropped at (190,40): capped, fallback 3 * S / c = 3 * 0.5 / 2 = 0.75.
 *   b.out (unlocked) dropped at (10,40): capped, fallback 3 * S / T = 3 -> scale 3. b.in (unlocked) dropped at (100,-20): not capped, scale 3.
 *   b.out (unlocked) dropped at (130,40): L = 30, parallel to c din 0 (fallback), d = 64.031: scale 30 * 0.5 / (0.5 * 21.344) = 1.4056 -> 1.406 -> snap 28.1 -> 28 -> 1.4, turn -45.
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

// ---- the glyph text. Five knots of an open stroke s1; every knot has its own tension 0.5. corner_turn = 20.
//   0 a (0,0)     dir 0                                   : first knot (no in handle). out handle (30,0)
//   1 b (100,40)  dir 45, in turn -45, out turn 45 scale 2 : a corner. din 0: in handle at b - 30 (1,0) = (70,40);
//                                                            dout 90, length 60 * 0.5 * 2 = 60: out handle (100,100)
//   2 c (150,80)  dir 0                                   : smooth interior. in (120,80), out (180,80)
//   3 e (200,80)  dir 90, out turn corner_turn (20)       : a corner with a locked (formula) turn
//   4 d (200,150) dir 90                                  : last knot (no out handle). in (200,120)
const B_LINE = "          - { name: b, at: [100, 40], dir: 45, width: 10, tension: 0.5, in: { turn: -45 }, out: { turn: 45, scale: 2 } }";
const C_LINE = "          - { name: c, at: [150, 80], dir: 0, width: 10, tension: 0.5 }";
const E_LINE = "          - { name: e, at: [200, 80], dir: 90, width: 10, tension: 0.5, out: { turn: corner_turn } }";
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
${B_LINE}
${C_LINE}
${E_LINE}
          - { name: d, at: [200, 150], dir: 90, width: 10, tension: 0.5 }
  spacing: { left: round, right: open }
`;
const SCOPE = { corner_turn: 20 };
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 150 };

type Side = { turn?: unknown; scale?: unknown };
type Knot = { name?: string; at: [number, number]; dir: unknown; tension?: unknown; in?: Side; out?: Side };
/**
 * Fake inspection. Reads the knots out of the text and gives each InspectedKnot its evaluated `in`/`out` (only the fields given).
 * A side's handle is 60 * tension * (side scale, else 1) long, along dir + (side turn, else 0): the out handle at at + len * unit(dout),
 * the in handle at at - len * unit(din). An open stroke's first knot has no in handle and its last no out handle.
 */
function fake(text: string, master: string, o: { extra?: Extra; closed?: boolean }): Inspected {
  const doc = parse(text) as { spec: { use: { id: string; with: { knots: Knot[] } }[] } };
  const val = (v: unknown) => (typeof v === "number" ? v : SCOPE[String(v) as keyof typeof SCOPE]);
  const ks = doc.spec.use[0]!.with.knots;
  const side = (s: Side | undefined) => (s === undefined ? undefined : {
    ...(s.turn !== undefined ? { turn: val(s.turn) } : {}), ...(s.scale !== undefined ? { scale: val(s.scale) } : {}),
  });
  const knots = ks.map((k, i) => {
    const dir = val(k.dir);
    const t = k.tension === undefined ? 0.5 : val(k.tension);
    const sIn = side(k.in), sOut = side(k.out);
    const end = (deg: number, len: number, sign: number): [number, number] => [k.at[0] + sign * len * Math.cos((deg * Math.PI) / 180), k.at[1] + sign * len * Math.sin((deg * Math.PI) / 180)];
    const first = !o.closed && i === 0, last = !o.closed && i === ks.length - 1;
    return {
      ...(k.name ? { name: k.name } : {}), at: k.at, dir, width: 10,
      ...(k.tension !== undefined ? { tension: t } : {}),
      ...(sIn ? { in: sIn } : {}), ...(sOut ? { out: sOut } : {}),
      ...(!first ? { handleIn: end(dir + (sIn?.turn ?? 0), 60 * t * (sIn?.scale ?? 1), -1) } : {}),
      ...(!last ? { handleOut: end(dir + (sOut?.turn ?? 0), 60 * t * (sOut?.scale ?? 1), 1) } : {}),
    };
  });
  const diagnostics = o.extra && o.extra.when(text) ? [{ ...o.extra.diag, doc: "Glyph/C", path: "", text: "", span: undefined }] : [];
  return {
    instances: [{ id: "s1", part: "spline", kind: "stroke", closed: !!o.closed, params: {}, tension: 0.5, knots, ports: [], outline: [sq("s1.0")], bbox: bb, pointCount: 6, segmentTypes: [["line"]] }],
    trims: [], attaches: [], diagnostics, bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {}, scope: SCOPE, __master: master,
  } as unknown as Inspected;
}
type Extra = { when: (t: string) => boolean; diag: { severity: "error" | "warning"; message: string } };
const SCALE = 2;

function setup(o: { source?: string; extra?: Extra; closed?: boolean; save?: (t: string) => Promise<SaveResult> } = {}) {
  const inspectSource = vi.fn((t: string, m: string) => fake(t, m, o));
  const save = vi.fn<(t: string) => Promise<SaveResult>>(o.save ?? (async () => ({ ok: true })));
  const onClose = vi.fn();
  const r = render(
    <ToolcribProvider>
      <GlyphEditor font="arcs" glyph="C" masters={["regular"]} source={o.source ?? SRC} inspectSource={inspectSource} save={save} onClose={onClose} />
    </ToolcribProvider>,
  );
  return { inspectSource, save, onClose, unmount: r.unmount, ...stub("C regular") };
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
const off = (b: HTMLElement) => (b as HTMLButtonElement).disabled === true || b.getAttribute("aria-disabled") === "true" || b.hasAttribute("data-disabled");
const status = () => screen.getByTestId("edit-status").textContent;
const num = (el: Element, a: string) => Number(el.getAttribute(a));
const sw = () => screen.getByTestId("edit-unlock");
const smoothBtn = () => screen.getByTestId("edit-make-smooth");
// READING R9: switch state from aria-checked / data-checked / checked.
const isOn = (el: Element) => el.getAttribute("aria-checked") === "true" || el.hasAttribute("data-checked") || (el as HTMLInputElement).checked === true;
const panel = () => screen.getByTestId("edit-panel").textContent ?? "";

type Ctl = ReturnType<typeof stub>;
function select(c: Ctl, i: number) {
  const k = knot(i);
  const p = c.client(num(k, "cx"), num(k, "cy"));
  fireEvent.pointerDown(k, { pointerId: 1, ...p });
  fireEvent.pointerUp(c.svg, { pointerId: 1, ...p });
}
function ensure(c: Ctl, i: number) { if (knot(i).getAttribute("data-active") !== "true") select(c, i); }
function dragTo(c: Ctl, handle: HTMLElement, x: number, y: number) {
  const from = c.client(num(handle, "cx"), num(handle, "cy"));
  fireEvent.pointerDown(handle, { pointerId: 1, ...from });
  fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(x, y) });
  fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(x, y) });
}
function edit(c: Ctl, i: number, side: "in" | "out", x: number, y: number) {
  ensure(c, i);
  const h = side === "in" ? hIn() : hOut();
  expect(h, `knot ${i} has an ${side} handle`).toBeTruthy();
  dragTo(c, h!, x, y);
}
function unlock(c: Ctl, i: number) {
  ensure(c, i);
  if (!isOn(sw())) fireEvent.click(sw());
  expect(isOn(sw())).toBe(true);
}
const knots = (text: string) => (parse(text) as { spec: { use: { with: { knots: Record<string, unknown>[] } }[] } }).spec.use[0]!.with.knots;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lastText = (m: { calls: any[][] }) => m.calls[m.calls.length - 1]![0] as string;
const sideLine = (side: "in" | "out") => {
  const m = panel().match(new RegExp(`\\b${side} turn\\s*(-?\\d+(?:\\.\\d+)?)\\s*scale\\s*(-?\\d+(?:\\.\\d+)?)`));
  return m ? { turn: Number(m[1]), scale: Number(m[2]) } : null;
};
/** The lines of `text` that differ from SRC (same line count required). */
const changedLines = (text: string) => {
  const a = SRC.split("\n"), b = text.split("\n");
  expect(b.length).toBe(a.length);
  return a.map((l, i) => (l === b[i] ? null : i)).filter((i): i is number => i !== null);
};
const lineOf = (l: string) => SRC.split("\n").indexOf(l);

const CAPPED_TEXT = "Handle at its longest: the segment length";
const capped = () => screen.queryByTestId("edit-capped");
const hAt = (h: HTMLElement) => ({ x: num(h, "cx"), y: num(h, "cy") });
function begin(c: Ctl, i: number, side: "in" | "out") {
  ensure(c, i);
  const h = (side === "in" ? hIn() : hOut())!;
  fireEvent.pointerDown(h, { pointerId: 1, ...c.client(hAt(h).x, hAt(h).y) });
}
const move = (c: Ctl, x: number, y: number) => fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(x, y) });
const release = (c: Ctl, x: number, y: number) => fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(x, y) });

describe("KE19 the capped line", () => {
  it("is not there with a knot selected and nothing being dragged", () => {
    const c = setup();
    select(c, 0);
    expect(capped()).toBeNull();
  });

  it("is not there while a drag is within the segment (a.out at (0,60): L = 60 < 107.7)", () => {
    const c = setup();
    begin(c, 0, "out");
    move(c, 0, 60);
    expect(capped()).toBeNull();
  });

  it("shows the exact words while the drag is capped (a.out at (0,120): L = 120 >= 107.7)", () => {
    const c = setup();
    begin(c, 0, "out");
    move(c, 0, 120);
    expect(capped()).toBeTruthy();
    expect(capped()!.textContent).toContain(CAPPED_TEXT);
  });

  it("follows the pointer: capped, back inside, capped again", () => {
    const c = setup();
    begin(c, 0, "out");
    move(c, 0, 120);
    expect(capped()).toBeTruthy();
    move(c, 0, 60);
    expect(capped()).toBeNull();
    move(c, 0, 300);
    expect(capped()).toBeTruthy();
  });

  it("is gone after release, and the written tension is the capped, snapped-up value 2.7 (dir 90)", () => {
    const c = setup();
    begin(c, 0, "out");
    move(c, 0, 120);
    release(c, 0, 120);
    expect(capped()).toBeNull();
    const a = knots(lastText(c.inspectSource.mock))[0]!;
    expect(a.dir).toBe(90);
    expect(a.tension).toBe(2.7);
  });

  it("is gone after pointercancel", () => {
    const c = setup();
    begin(c, 0, "out");
    move(c, 0, 120);
    expect(capped()).toBeTruthy();
    fireEvent.pointerCancel(c.svg, { pointerId: 1 });
    expect(capped()).toBeNull();
  });

  it("is not shown for a refused drag (the drop on the knot)", () => {
    const c = setup();
    begin(c, 0, "out");
    move(c, 0, 120);
    expect(capped()).toBeTruthy();
    move(c, 0, 0);
    expect(capped()).toBeNull();
  });

  it("locked drag on a corner: b.out at (190,40) is capped (fallback), writes dir 315 and tension 0.75", () => {
    const c = setup();
    begin(c, 1, "out");
    move(c, 190, 40);
    expect(capped()).toBeTruthy();
    release(c, 190, 40);
    expect(capped()).toBeNull();
    const b = knots(lastText(c.inspectSource.mock))[1]!;
    expect(b.dir).toBe(315);
    expect(b.tension).toBe(0.75);
  });

  it("unlocked drag: b.out at (10,40) is capped (scale 3); b.in at (100,-20) is not (scale 3)", () => {
    const c = setup();
    unlock(c, 1);
    begin(c, 1, "out");
    move(c, 10, 40);
    expect(capped()).toBeTruthy();
    expect(capped()!.textContent).toContain(CAPPED_TEXT);
    release(c, 10, 40);
    expect(capped()).toBeNull();
    expect(knots(lastText(c.inspectSource.mock))[1]!.out).toEqual({ turn: 135, scale: 3 });
    begin(c, 1, "in");
    move(c, 100, -20);
    expect(capped()).toBeNull();
    release(c, 100, -20);
    expect(knots(lastText(c.inspectSource.mock))[1]!.in).toEqual({ turn: 45, scale: 3 });
  });

  it("the line is also shown for a capped unlocked drag on a smooth knot (c.out at (150,200): L = 120 >= d(c,e) = 50)", () => {
    const c = setup();
    unlock(c, 2);
    begin(c, 2, "out");
    move(c, 150, 200);
    expect(capped()).toBeTruthy();
    release(c, 150, 200);
    expect(capped()).toBeNull();
  });
});

describe("KE19 the drift is gone", () => {
  it("locked: a.out past the cap (2.7), released, then dragged back to (0,60) writes 1.5, exactly what a fresh drag to (0,60) writes", () => {
    const c = setup();
    edit(c, 0, "out", 0, 120);
    expect(knots(lastText(c.inspectSource.mock))[0]!.tension).toBe(2.7);
    edit(c, 0, "out", 0, 60);
    const a = knots(lastText(c.inspectSource.mock))[0]!;
    expect(a.dir).toBe(90);
    expect(a.tension).toBe(1.5);
    const written = lastText(c.inspectSource.mock);
    c.unmount();
    const fresh = setup();
    edit(fresh, 0, "out", 0, 60);
    expect(written).toBe(lastText(fresh.inspectSource.mock));
  });

  it("locked: back to a nearer point (0,30) gives 0.75 (30 / 40), whatever came before", () => {
    const c = setup();
    edit(c, 0, "out", 0, 120);
    edit(c, 0, "out", 0, 30);
    expect(knots(lastText(c.inspectSource.mock))[0]!.tension).toBe(0.75);
  });

  it("locked, in one drag: past the cap and back inside before releasing gives the value for the release point", () => {
    const c = setup();
    begin(c, 0, "out");
    move(c, 0, 120);
    move(c, 0, 400);
    move(c, 0, 60);
    release(c, 0, 60);
    expect(knots(lastText(c.inspectSource.mock))[0]!.tension).toBe(1.5);
  });

  it("unlocked: b.out past the cap (scale 3), released, then dragged to (130,40) writes turn -45, scale 1.4: the same text as a fresh drag", () => {
    const c = setup();
    unlock(c, 1);
    dragTo(c, hOut()!, 10, 40);
    expect(knots(lastText(c.inspectSource.mock))[1]!.out).toEqual({ turn: 135, scale: 3 });
    dragTo(c, hOut()!, 130, 40);
    expect(knots(lastText(c.inspectSource.mock))[1]!.out).toEqual({ turn: -45, scale: 1.4 });
    const written = lastText(c.inspectSource.mock);
    c.unmount();
    const fresh = setup();
    unlock(fresh, 1);
    dragTo(fresh, hOut()!, 130, 40);
    expect(written).toBe(lastText(fresh.inspectSource.mock));
  });
});