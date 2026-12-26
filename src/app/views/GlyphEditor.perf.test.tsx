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
 * Rule (owner/coordinator, 2026-12-26): during a handle drag `inspectSource` is called at most once per DISTINCT snapped result (dir, tension),
 * plus the baseline calls. Many pointermoves that snap to the same dir/tension must not inspect again; entering a new snapped cell inspects at most
 * once; release adds at most one more call. Returning to an earlier cell may or may not re-inspect (not asserted).
 * Geometry: knot a at (0,0), dir 0, tension 0.5, out handle (30,0). A drop at angle T (deg), distance L has raw dir T and raw tension 0.5 * L / 30.
 * Step 15 degrees and 0.05: angles 0..3 snap to dir 0. L = 45 -> 0.75, L = 60 -> 1.0, L = 75 -> 1.25. Lengths within +-0.5 of those stay in the
 * same cell (0.5 * 0.5 / 30 = 0.0083 < half a step 0.025).
 * Cells: A = (0, 0.75), B = (0, 1.0), C = (0, 1.25).
 */
const polar = (angle: number, len: number): [number, number] => [len * Math.cos((angle * Math.PI) / 180), len * Math.sin((angle * Math.PI) / 180)];
const calls = (c: ReturnType<typeof setup>) => c.inspectSource.mock.calls.length;

describe("live preview inspects once per distinct snapped result", () => {
  function start() {
    const c = setup();
    select(c, 0);
    fireEvent.pointerDown(screen.getByTestId("edit-handle-out"), { pointerId: 1, ...c.client(30, 0) });
    return { c, baseline: calls(c) };
  }
  const move = (c: ReturnType<typeof setup>, angle: number, len: number) => fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(...polar(angle, len)) });

  it("seven moves inside one snapped cell inspect at most once", () => {
    const { c, baseline } = start();
    for (const [a, l] of [[0, 45], [1, 44.6], [2, 45.4], [3, 45], [0.5, 44.8], [1.5, 45.2], [2.5, 45.1]] as const) move(c, a, l);
    expect(calls(c) - baseline).toBeLessThanOrEqual(1);
  });

  it("after the first move into a cell, further moves in the same cell add no call at all", () => {
    const { c } = start();
    move(c, 0, 45);
    const after = calls(c);
    for (const [a, l] of [[1, 44.6], [2, 45.4], [3, 45], [0.5, 44.8], [1.5, 45.2], [2.5, 45.1]] as const) move(c, a, l);
    expect(calls(c)).toBe(after);
  });

  it("entering a new snapped cell inspects at most once more", () => {
    const { c } = start();
    move(c, 0, 45);
    const inA = calls(c);
    move(c, 0, 60);
    expect(calls(c) - inA).toBeLessThanOrEqual(1);
    const inB = calls(c);
    move(c, 1, 60.3);
    expect(calls(c)).toBe(inB);
    move(c, 0, 75);
    expect(calls(c) - inB).toBeLessThanOrEqual(1);
  });

  it("a 20-move drag over three distinct snapped cells, then release, makes at most baseline + 3 + 1 inspect calls", () => {
    const { c, baseline } = start();
    const seq: Array<[number, number]> = [
      [0, 45], [1, 44.6], [2, 45.4], [3, 45], [0.5, 44.8], [1.5, 45.2], [2.5, 45.1],
      [0, 60], [1, 59.6], [2, 60.4], [3, 60], [0.5, 59.8], [1.5, 60.2], [2.5, 60.1],
      [0, 75], [1, 74.6], [2, 75.4], [3, 75], [0.5, 74.8], [1.5, 75.2],
    ];
    expect(seq).toHaveLength(20);
    for (const [a, l] of seq) move(c, a, l);
    const during = calls(c) - baseline;
    expect(during).toBeLessThanOrEqual(3);
    fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(...polar(1.5, 75.2)) });
    expect(calls(c) - baseline).toBeLessThanOrEqual(3 + 1);
    // And it did commit the last cell: dir 0, tension 1.25.
    const a = knots(lastText(c.inspectSource.mock))[0]!;
    expect(a.dir).toBe(0);
    expect(a.tension).toBe(1.25);
    expect(status()).toBe("Unsaved changes");
  });

  it("a drag that snaps back to the current values inspects nothing new while it stays there", () => {
    const { c } = start();
    move(c, 5, 31); // base: dir 5 -> 0, tension 0.5 * 31 / 30 = 0.5167 -> 10.33 steps -> 0.5, the committed values
    const after = calls(c);
    move(c, 4, 30.5); // tension 0.508 -> 10.17 steps -> 0.5; angle 4 -> dir 0
    move(c, 6, 31.2); // tension 0.5 * 31.2 / 30 = 0.52 -> 10.4 steps -> 0.5; (31.5 would be 0.525, the tie that rounds up to 0.55, a different cell)
    expect(calls(c)).toBe(after);
  });
});
