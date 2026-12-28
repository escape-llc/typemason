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
 * Contract: issue #122 "Bug (owner report): in the real app, clicking a knot in the editor does nothing".
 *  - A press on a knot that moves < 4 client px (Euclidean, from the pointerdown point) before pointerup is a click and toggles the knot.
 *    4 px or more is a drag: no toggle.
 *  - A `click` dispatched to the svg right after a knot pointerdown/pointerup (what pointer capture does) must not clear the active knot.
 *  - A genuine empty-canvas click (pointerdown + up + click all on the svg, no knot press) still clears it.
 *  - Handle drags unchanged.
 * Client px offsets below are added to the knot's client point; the stub maps 1 font unit to SCALE=2 client px, but the offsets are in client px.
 */
type Ctl2 = ReturnType<typeof stub>;
const at = (c: Ctl2, i: number) => c.client(num(knot(i), "cx"), num(knot(i), "cy"));
const off2 = (p: { clientX: number; clientY: number }, dx: number, dy: number) => ({ clientX: p.clientX + dx, clientY: p.clientY + dy });
/** Real-browser sequence for a press on a knot: down on the dot, small moves on the svg, up on the svg, then the click lands on the svg (pointer capture). */
function pressKnot(c: Ctl2, i: number, moves: Array<[number, number]> = [], end: [number, number] = moves[moves.length - 1] ?? [0, 0], svgClick = true) {
  const p = at(c, i);
  fireEvent.pointerDown(knot(i), { pointerId: 1, ...p });
  for (const [dx, dy] of moves) fireEvent.pointerMove(c.svg, { pointerId: 1, ...off2(p, dx, dy) });
  fireEvent.pointerUp(c.svg, { pointerId: 1, ...off2(p, end[0], end[1]) });
  if (svgClick) fireEvent.click(c.svg, off2(p, end[0], end[1]));
}
const active = (i: number) => knot(i).getAttribute("data-active");

describe("GlyphEditor click on a knot (real-browser event order)", () => {
  it("(1) a press with 1 px of jitter, then the svg click, leaves the knot active", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 0]]);
    expect(active(1)).toBe("true");
  });

  it("(1) 2 px and 3 px jitter over several moves (ending at (2,1) = 2.24 px) is still a click", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 0], [3, 0], [2, 1]]);
    expect(active(1)).toBe("true");
    expect(screen.getByTestId("edit-panel-knot").textContent).toContain("s1 / b");
  });

  it("(1) the end point decides, not the farthest point visited: out to (3,0) and back to (0,0) is a click", () => {
    const c = setup();
    pressKnot(c, 2, [[3, 0], [0, 0]]);
    expect(active(2)).toBe("true");
  });

  it("(1) the panel and handles follow the click (b shows both handles)", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 1]]);
    expect(hIn()).toBeTruthy();
    expect(hOut()).toBeTruthy();
  });

  it("(2) a move of (3,2) = 3.6 px is a click", () => {
    const c = setup();
    pressKnot(c, 1, [[3, 2]]);
    expect(active(1)).toBe("true");
  });

  it("(2) a move of 3.9 px along an axis, (3.9, 0), is a click", () => {
    const c = setup();
    pressKnot(c, 1, [[3.9, 0]]);
    expect(active(1)).toBe("true");
  });

  it("(2) a move of exactly 4 px, (4,0), is a drag: the knot is not toggled on", () => {
    const c = setup();
    pressKnot(c, 1, [[4, 0]]);
    expect(active(1)).toBe("false");
  });

  it("(2) a move of (3,3) = 4.24 px is a drag: not toggled on", () => {
    const c = setup();
    pressKnot(c, 1, [[3, 3]]);
    expect(active(1)).toBe("false");
  });

  it("(2) Euclidean, not per axis: (3,3) is a drag although each axis is under 4", () => {
    const c = setup();
    pressKnot(c, 0, [[3, 3]]);
    expect(active(0)).toBe("false");
    pressKnot(c, 0, [[3, 2]]);
    expect(active(0)).toBe("true");
  });

  it("(2) a drag of an active knot (4 px) does not toggle it off, and the svg click that follows does not clear it", () => {
    const c = setup();
    pressKnot(c, 1, []);
    expect(active(1)).toBe("true");
    pressKnot(c, 1, [[4, 0]]);
    expect(active(1)).toBe("true");
  });

  it("(2) the distance is measured at release from the pointerdown point, with a negative direction too: (-3,-2) is a click, (-4,0) a drag", () => {
    const c = setup();
    pressKnot(c, 1, [[-3, -2]]);
    expect(active(1)).toBe("true");
    pressKnot(c, 1, [[-4, 0]]);
    expect(active(1)).toBe("true"); // the drag leaves it as it was
    pressKnot(c, 1, [[-3, -2]]);
    expect(active(1)).toBe("false"); // a click toggles it off
  });

  it("(3) clicking the active knot again with jitter plus the svg click toggles it off", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 1]]);
    expect(active(1)).toBe("true");
    pressKnot(c, 1, [[2, 1]]);
    expect(active(1)).toBe("false");
    expect(hIn()).toBeNull();
  });

  it("(3) clicking another knot moves the active mark (only one is ever active)", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 0]]);
    pressKnot(c, 2, [[1, 0]]);
    expect(active(2)).toBe("true");
    expect(active(1)).toBe("false");
  });

  it("(3) works the same with no jitter at all and the svg click", () => {
    const c = setup();
    pressKnot(c, 1);
    expect(active(1)).toBe("true");
    pressKnot(c, 1);
    expect(active(1)).toBe("false");
  });

  it("(3) and without the svg click (synthetic order), as before", () => {
    const c = setup();
    pressKnot(c, 1, [], [0, 0], false);
    expect(active(1)).toBe("true");
    pressKnot(c, 1, [], [0, 0], false);
    expect(active(1)).toBe("false");
  });
});

describe("GlyphEditor click on empty canvas", () => {
  const emptyClick = (c: Ctl2) => {
    const p = c.client(-50, -50);
    fireEvent.pointerDown(c.svg, { pointerId: 1, ...p });
    fireEvent.pointerUp(c.svg, { pointerId: 1, ...p });
    fireEvent.click(c.svg, p);
  };

  it("(4) pointerdown + pointerup + click all on the svg clears the active knot", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 0]]);
    expect(active(1)).toBe("true");
    emptyClick(c);
    expect(active(1)).toBe("false");
    expect(screen.getByTestId("edit-panel").textContent).toContain("Select a knot to edit its handles.");
  });

  it("(4) with nothing active an empty click changes nothing", () => {
    const c = setup();
    emptyClick(c);
    expect(activeCount()).toBe(0);
  });

  it("(5) the svg click right after a knot press does not clear it, but a later genuine empty click does", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 0]]); // includes the svg click
    expect(active(1)).toBe("true");
    emptyClick(c);
    expect(active(1)).toBe("false");
  });

  it("(5) a second svg click with no new press (a stray click) is a genuine empty click and clears", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 0]]);
    expect(active(1)).toBe("true");
    fireEvent.click(c.svg, c.client(-50, -50));
    expect(active(1)).toBe("false");
  });

  it("(5) a knot press, then an empty press+click, then another knot press: the last knot is active and only it", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 0]]);
    emptyClick(c);
    pressKnot(c, 2, [[0, 1]]);
    expect(active(2)).toBe("true");
    expect(activeCount()).toBe(1);
  });
});

describe("GlyphEditor handle presses are unchanged", () => {
  it("(6) a handle press with no movement, with the svg click that pointer capture adds, does nothing and keeps the knot active", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 0]]);
    const h = hOut()!;
    const p = c.client(num(h, "cx"), num(h, "cy"));
    fireEvent.pointerDown(h, { pointerId: 1, ...p });
    fireEvent.pointerUp(c.svg, { pointerId: 1, ...p });
    fireEvent.click(c.svg, p);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(alerts()).toHaveLength(0);
    expect(active(1)).toBe("true");
  });

  it("(6) a handle drag still edits (a's out handle (30,0) to (0,60): dir 90, tension 1.5), then the svg click does not clear the knot", () => {
    const c = setup();
    pressKnot(c, 0, [[1, 0]]);
    const h = hOut()!;
    fireEvent.pointerDown(h, { pointerId: 1, ...c.client(30, 0) });
    fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(0, 60) });
    fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(0, 60) });
    fireEvent.click(c.svg, c.client(0, 60));
    const a = knots(lastText(c.inspectSource.mock))[0]!;
    expect(a.dir).toBe(90);
    expect(a.tension).toBe(1.5); // KE14: M = (0,40), t = 40, L = 60 < d = 107.7: 60 / 40
    expect(status()).toBe("Unsaved changes");
    expect(active(0)).toBe("true");
  });

  it("(6) a handle drag of only a few px still counts as an edit, not a knot click (the handle is not a knot)", () => {
    const c = setup();
    pressKnot(c, 0, [[1, 0]]);
    const h = hOut()!;
    const p = c.client(30, 0);
    fireEvent.pointerDown(h, { pointerId: 1, ...p });
    fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(0, 60) });
    fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(0, 60) });
    expect(knots(lastText(c.inspectSource.mock))[0]!.dir).toBe(90);
  });
});

describe("GlyphEditor: a swallowed-click flag from an earlier press must not eat a later genuine empty click", () => {
  const emptyClick2 = (c: Ctl2) => {
    const p = c.client(-50, -50);
    fireEvent.pointerDown(c.svg, { pointerId: 1, ...p });
    fireEvent.pointerUp(c.svg, { pointerId: 1, ...p });
    fireEvent.click(c.svg, p);
  };

  it("a knot press with no svg click after it (synthetic order), then a genuine empty press + click: the first empty click clears", () => {
    const c = setup();
    pressKnot(c, 1, [[1, 0]], [1, 0], false);
    expect(active(1)).toBe("true");
    emptyClick2(c);
    expect(active(1)).toBe("false");
    expect(activeCount()).toBe(0);
  });

  it("a handle press + drag + pointerup with no svg click after it, then a genuine empty click: clears the active knot", () => {
    const c = setup();
    pressKnot(c, 0, [[1, 0]]);
    expect(active(0)).toBe("true");
    const h = hOut()!;
    fireEvent.pointerDown(h, { pointerId: 1, ...c.client(30, 0) });
    fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(0, 60) });
    fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(0, 60) });
    expect(active(0)).toBe("true");
    emptyClick2(c);
    expect(active(0)).toBe("false");
  });

  it("a knot drag (4 px) with no svg click, then a genuine empty click: clears", () => {
    const c = setup();
    pressKnot(c, 1, []);
    pressKnot(c, 1, [[4, 0]], [4, 0], false);
    expect(active(1)).toBe("true");
    emptyClick2(c);
    expect(active(1)).toBe("false");
  });
});
