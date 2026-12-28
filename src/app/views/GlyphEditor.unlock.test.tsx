import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { parse } from "yaml";
import { ToolcribProvider } from "#toolcrib";
import { GlyphEditor } from "./GlyphEditor.tsx";

/*
 * Independent tests for issue #141 (editor part), laws KE08 to KE13. Written from the issue's contract and docs/LAWS.md, without
 * reading GlyphEditor. Harness copied from GlyphEditor.snap.test.tsx (the fake inspector is extended with in/out).
 * Expected numbers are hand arithmetic, shown next to each drag.
 *
 * READINGS (choices the contract does not settle word for word):
 *  R8  (KE11) The panel numbers are compared as numbers: `in turn <t> scale <s>` is matched with any decimals and spacing, so
 *      "turn -45.00 scale 1.000" and "turn -45 scale 1" both pass. The text is read from data-testid="edit-panel".
 *  R9  (KE08) The switch's state is read from aria-checked / data-checked / checked, and "disabled" from disabled / aria-disabled /
 *      data-disabled, so a toolcrib Switch or another switch control passes.
 *  R10 (KE10) After Make smooth the same knot stays active (today: the active knot survives an edit while it exists), so the button
 *      is then disabled.
 *  R11 (KE09) An unlocked drag on a knot whose turn is a formula (e: out turn corner_turn) is refused with the lock error shown as an
 *      alert and nothing recorded, like today's locked dir.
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

describe("KE08 the Unlock tangents switch", () => {
  it("is off when the screen opens", () => {
    const c = setup();
    select(c, 1);
    expect(isOn(sw())).toBe(false);
    expect(off(sw())).toBe(false);
  });

  it("is labelled 'Unlock tangents'", () => {
    const c = setup();
    select(c, 1);
    expect(screen.getByRole("switch", { name: /unlock tangents/i })).toBeTruthy();
  });

  it("keeps its setting while other knots are selected (b on, then c, then b again)", () => {
    const c = setup();
    unlock(c, 1);
    select(c, 2);
    expect(isOn(sw())).toBe(true);
    select(c, 1);
    expect(isOn(sw())).toBe(true);
  });

  it("is never stored: switching it writes no text, records no undo step and leaves the status Saved", () => {
    const c = setup();
    unlock(c, 1);
    fireEvent.click(sw());
    fireEvent.click(sw());
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(off(btn("Save"))).toBe(true);
    expect(c.inspectSource.mock.calls.every(([t]) => t === SRC)).toBe(true);
  });

  it("is off again when the screen is opened again", () => {
    const c = setup();
    unlock(c, 1);
    c.unmount();
    const c2 = setup();
    select(c2, 1);
    expect(isOn(sw())).toBe(false);
  });

  it("is disabled on the first and the last knot of an open stroke (K08), enabled on interior knots", () => {
    const c = setup();
    select(c, 0);
    expect(off(sw())).toBe(true);
    select(c, 4);
    expect(off(sw())).toBe(true);
    for (const i of [1, 2, 3]) { select(c, i); expect(off(sw()), `knot ${i}`).toBe(false); }
  });

  it("is enabled on the first and last knot of a closed stroke", () => {
    const c = setup({ closed: true });
    select(c, 0);
    expect(off(sw())).toBe(false);
    select(c, 4);
    expect(off(sw())).toBe(false);
  });
});

describe("KE09 drags on a corner", () => {
  // KE14: b (100,40), out scale 2, dropped at (190,40): L = 90, a = 0, dir = 0 - 45 = -45 -> 315. Segment b -> c (150,80), c din = 0: parallel to the
  // new dout 0, so the fallback. d = |(50,40)| = 64.031 <= L: capped. Smallest tension reaching d in the fallback: 3 * S / c = 3 * 0.5 / 2 = 0.75.
  it("locked out drag on b: to (190,40) is a = 0, dir = 0 - out turn 45 = -45 -> 315; capped (fallback, c = 2): tension 3 * 0.5 / 2 = 0.75; only dir and tension change", () => {
    const c = setup();
    edit(c, 1, "out", 190, 40);
    const want = SRC.replace(B_LINE, B_LINE.replace("dir: 45,", "dir: 315,").replace("tension: 0.5,", "tension: 0.75,"));
    expect(lastText(c.inspectSource.mock)).toBe(want);
    expect(status()).toBe("Unsaved changes");
  });

  // KE14: din = 90, a dout = 0: the lines y = 0 and x = 100 meet at M = (100,0), |bM| = 40 (both t, s > 0), c (in scale) = 1; L = 30 < d = 107.7:
  // tension = 30 / (1 * 40) = 0.75.
  it("locked in drag on b: to (100,10): at - to = (0,30), a = 90, dir = 90 - (-45) = 135; tension 30 / 40 = 0.75", () => {
    const c = setup();
    edit(c, 1, "in", 100, 10);
    expect(lastText(c.inspectSource.mock)).toBe(SRC.replace(B_LINE, B_LINE.replace("dir: 45,", "dir: 135,").replace("tension: 0.5,", "tension: 0.75,")));
  });

  // KE15: L = 90 >= d = 64.031 (segment b -> c, parallel tangents: fallback): capped, smallest scale reaching d is 3 * S / T = 3 * 0.5 / 0.5 = 3.
  it("unlocked out drag on b: to (10,40) is a = 180, turn = 180 - 45 = 135, capped scale 3 * 0.5 / 0.5 = 3; dir, tension and in unchanged", () => {
    const c = setup();
    unlock(c, 1);
    dragTo(c, hOut()!, 10, 40);
    const text = lastText(c.inspectSource.mock);
    expect(text).toBe(SRC.replace(B_LINE, B_LINE.replace("out: { turn: 45, scale: 2 }", "out: { turn: 135, scale: 3 }")));
    expect(status()).toBe("Unsaved changes");
  });

  // KE15: din = 90, a dout = 0: M = (100,0), |bM| = 40, T = 0.5, L = 60 < d: scale = L / (T * t) = 60 / (0.5 * 40) = 3.
  it("unlocked in drag on b: to (100,-20): a = 90, turn = 90 - 45 = 45, scale = 60 / (0.5 * 40) = 3; only b's in map changes", () => {
    const c = setup();
    unlock(c, 1);
    dragTo(c, hIn()!, 100, -20);
    const text = lastText(c.inspectSource.mock);
    expect(changedLines(text)).toEqual([lineOf(B_LINE)]);
    const b = knots(text)[1]!, b0 = knots(SRC)[1]!;
    expect(b.in).toEqual({ turn: 45, scale: 3 });
    expect({ ...b, in: undefined }).toEqual({ ...b0, in: undefined });
    // the out map is byte-identical
    expect(text.split("\n")[lineOf(B_LINE)]).toContain("out: { turn: 45, scale: 2 }");
    expect(text.split("\n")[lineOf(B_LINE)]).toContain("dir: 45, width: 10, tension: 0.5,");
  });

  // KE15: c (150,80) T = 0.5, dropped at (150,140): L = 60, turn 90. c's next knot is e (200,80), d = 50; e's din = 90 (dir 90, no in turn): parallel to the drop
  // direction 90, so the fallback. L = 60 >= d = 50: capped; the smallest scale reaching d is 3 * S / T = 3 * 0.5 / 0.5 = 3 (on a step, stays 3).
  it("unlocked out drag on the smooth knot c: to (150,140) is a = 90, turn 90, capped fallback scale 3: c gains out { turn: 90, scale: 3 } only", () => {
    const c = setup();
    unlock(c, 2);
    dragTo(c, hOut()!, 150, 140);
    const text = lastText(c.inspectSource.mock);
    expect(changedLines(text)).toEqual([lineOf(C_LINE)]);
    expect(knots(text)[2]).toEqual({ ...knots(SRC)[2], out: { turn: 90, scale: 3 } });
    expect(text.split("\n")[lineOf(C_LINE)]!.startsWith("          - { name: c, at: [150, 80], dir: 0, width: 10, tension: 0.5")).toBe(true);
    expect(knot(2).getAttribute("data-corner")).toBe("true");
  });

  it("a locked drag after switching back off writes dir and tension again (switch on, off, then b out to (190,40))", () => {
    const c = setup();
    unlock(c, 1);
    fireEvent.click(sw());
    expect(isOn(sw())).toBe(false);
    dragTo(c, hOut()!, 190, 40);
    expect(lastText(c.inspectSource.mock)).toBe(SRC.replace(B_LINE, B_LINE.replace("dir: 45,", "dir: 315,").replace("tension: 0.5,", "tension: 0.75,")));
  });

  it("an unlocked drag that adds an error is refused: the error is shown, nothing is recorded, the panel still reads out turn 45 scale 2", () => {
    const c = setup({ extra: { when: (t) => t !== SRC, diag: { severity: "error", message: "glyph C: knot b: the corner is sharper than 120 degrees" } } });
    unlock(c, 1);
    dragTo(c, hOut()!, 10, 40);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]!.textContent).toContain("the corner is sharper than 120 degrees");
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(off(btn("Save"))).toBe(true);
    const o = sideLine("out");
    expect(o).not.toBeNull();
    expect(o!.turn).toBeCloseTo(45, 6);
    expect(o!.scale).toBeCloseTo(2, 6);
  });

  it("a locked drag on a corner that adds an error is refused the same way", () => {
    const c = setup({ extra: { when: (t) => t !== SRC, diag: { severity: "error", message: "glyph C: knot b folds" } } });
    edit(c, 1, "out", 190, 40);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]!.textContent).toContain("glyph C: knot b folds");
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });

  it("READING R11: an unlocked drag on e, whose out turn is the formula corner_turn (20), to (200,140) (turn 0) is refused as locked", () => {
    const c = setup();
    unlock(c, 3);
    dragTo(c, hOut()!, 200, 140);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]!.textContent).toMatch(/turn/);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });
});

describe("KE10 Make smooth", () => {
  it("is enabled only when the active knot has in or out (b and e), disabled on a, c, d", () => {
    const c = setup();
    for (const [i, enabled] of [[0, false], [1, true], [2, false], [3, true], [4, false]] as const) {
      select(c, i);
      expect(off(smoothBtn()), `knot ${i}`).toBe(!enabled);
    }
  });

  it("on b deletes its in and out; the rest of the file is byte-identical", () => {
    const c = setup();
    select(c, 1);
    fireEvent.click(smoothBtn());
    expect(lastText(c.inspectSource.mock)).toBe(SRC.replace(B_LINE, "          - { name: b, at: [100, 40], dir: 45, width: 10, tension: 0.5 }"));
    expect(status()).toBe("Unsaved changes");
    expect(knot(1).getAttribute("data-corner")).toBe("false");
  });

  it("on e deletes an out holding an expression", () => {
    const c = setup();
    select(c, 3);
    fireEvent.click(smoothBtn());
    expect(lastText(c.inspectSource.mock)).toBe(SRC.replace(E_LINE, "          - { name: e, at: [200, 80], dir: 90, width: 10, tension: 0.5 }"));
  });

  it("READING R10: afterwards the knot stays active and the button is disabled", () => {
    const c = setup();
    select(c, 1);
    fireEvent.click(smoothBtn());
    expect(knot(1).getAttribute("data-active")).toBe("true");
    expect(off(smoothBtn())).toBe(true);
  });

  it("one click is one undo step: one Undo restores the saved text and the status Saved; Redo smooths again", () => {
    const c = setup();
    select(c, 1);
    fireEvent.click(smoothBtn());
    fireEvent.click(btn("Undo"));
    expect(lastText(c.inspectSource.mock)).toBe(SRC);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(knot(1).getAttribute("data-corner")).toBe("true");
    fireEvent.click(btn("Redo"));
    expect(knots(lastText(c.inspectSource.mock))[1]).toEqual({ name: "b", at: [100, 40], dir: 45, width: 10, tension: 0.5 });
    expect(status()).toBe("Unsaved changes");
  });
});

describe("KE11 the panel and data-corner", () => {
  it("b shows `in turn -45 scale 1` (scale missing: 1) and `out turn 45 scale 2`", () => {
    const c = setup();
    select(c, 1);
    const i = sideLine("in"), o = sideLine("out");
    expect(i, panel()).not.toBeNull();
    expect(o, panel()).not.toBeNull();
    expect(i!.turn).toBeCloseTo(-45, 6); expect(i!.scale).toBeCloseTo(1, 6);
    expect(o!.turn).toBeCloseTo(45, 6); expect(o!.scale).toBeCloseTo(2, 6);
  });

  it("e shows `out turn 20 scale 1` (the evaluated formula) and no in line", () => {
    const c = setup();
    select(c, 3);
    const o = sideLine("out");
    expect(o, panel()).not.toBeNull();
    expect(o!.turn).toBeCloseTo(20, 6); expect(o!.scale).toBeCloseTo(1, 6);
    expect(sideLine("in")).toBeNull();
  });

  it("a smooth knot (c) shows neither line", () => {
    const c = setup();
    select(c, 2);
    expect(sideLine("in")).toBeNull();
    expect(sideLine("out")).toBeNull();
    expect(panel()).not.toMatch(/\b(in|out) turn\b/);
  });

  it("the lines follow an unlocked drag: after b out to (10,40) the panel reads out turn 135 scale 3", () => {
    const c = setup();
    unlock(c, 1);
    dragTo(c, hOut()!, 10, 40);
    const o = sideLine("out");
    expect(o, panel()).not.toBeNull();
    expect(o!.turn).toBeCloseTo(135, 6); expect(o!.scale).toBeCloseTo(3, 6);
  });

  it("data-corner is 'true' on b and e and 'false' on a, c and d, with or without an active knot", () => {
    const c = setup();
    const want = ["false", "true", "false", "true", "false"];
    want.forEach((v, i) => expect(knot(i).getAttribute("data-corner"), `knot ${i}`).toBe(v));
    select(c, 1);
    want.forEach((v, i) => expect(knot(i).getAttribute("data-corner"), `knot ${i} (b active)`).toBe(v));
  });
});

describe("KE12 undo, redo, Save and the dirty guard for the new edits", () => {
  it("unlocked drag: Undo restores the saved text, Redo brings the edit back", () => {
    const c = setup();
    unlock(c, 1);
    dragTo(c, hOut()!, 10, 40);
    const edited = lastText(c.inspectSource.mock);
    expect(off(btn("Undo"))).toBe(false);
    expect(off(btn("Save"))).toBe(false);
    fireEvent.click(btn("Undo"));
    expect(lastText(c.inspectSource.mock)).toBe(SRC);
    expect(status()).toBe("Saved");
    fireEvent.click(btn("Redo"));
    expect(lastText(c.inspectSource.mock)).toBe(edited);
    expect(status()).toBe("Unsaved changes");
  });

  it("Ctrl+Z undoes a Make smooth and Ctrl+Y redoes it", () => {
    const c = setup();
    select(c, 1);
    fireEvent.click(smoothBtn());
    fireEvent.keyDown(screen.getByTestId("edit-canvas"), { key: "z", ctrlKey: true });
    expect(status()).toBe("Saved");
    expect(lastText(c.inspectSource.mock)).toBe(SRC);
    fireEvent.keyDown(screen.getByTestId("edit-canvas"), { key: "y", ctrlKey: true });
    expect(status()).toBe("Unsaved changes");
  });

  it("an unlocked drag and a Make smooth undo one at a time; the switch adds no step", () => {
    const c = setup();
    unlock(c, 2);
    dragTo(c, hOut()!, 150, 140); // c gains out { turn: 90, scale: 3 }
    const afterDrag = lastText(c.inspectSource.mock);
    fireEvent.click(sw()); // switch off: no step
    select(c, 1);
    fireEvent.click(smoothBtn());
    fireEvent.click(btn("Undo"));
    expect(lastText(c.inspectSource.mock)).toBe(afterDrag);
    fireEvent.click(btn("Undo"));
    expect(lastText(c.inspectSource.mock)).toBe(SRC);
    expect(off(btn("Undo"))).toBe(true);
  });

  it("Save after an unlocked drag saves the present text once, then the status is Saved", async () => {
    const c = setup();
    unlock(c, 1);
    dragTo(c, hOut()!, 10, 40);
    const present = lastText(c.inspectSource.mock);
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(c.save).toHaveBeenCalledTimes(1);
    expect(c.save).toHaveBeenCalledWith(present);
  });

  it("Save after Make smooth saves the smoothed text", async () => {
    const c = setup();
    select(c, 1);
    fireEvent.click(smoothBtn());
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(c.save).toHaveBeenCalledWith(SRC.replace(B_LINE, "          - { name: b, at: [100, 40], dir: 45, width: 10, tension: 0.5 }"));
  });

  it("Back to glyph after Make smooth warns about unsaved changes and does not close", () => {
    const c = setup();
    select(c, 1);
    fireEvent.click(smoothBtn());
    fireEvent.click(btn("Back to glyph"));
    expect(c.onClose).not.toHaveBeenCalled();
    expect(screen.getByText("You have unsaved changes.")).toBeTruthy();
  });

  it("Back to glyph after an unlocked drag warns too; Discard changes closes without saving", () => {
    const c = setup();
    unlock(c, 1);
    dragTo(c, hIn()!, 100, -20);
    fireEvent.click(btn("Back to glyph"));
    expect(c.onClose).not.toHaveBeenCalled();
    fireEvent.click(btn("Discard changes"));
    expect(c.onClose).toHaveBeenCalledTimes(1);
    expect(c.save).not.toHaveBeenCalled();
  });
});

describe("KE13 pointer hygiene", () => {
  it("the drawing's svg has touch-action: none", () => {
    const c = setup();
    const st = c.svg.style as CSSStyleDeclaration & { touchAction?: string };
    const v = st.touchAction || st.getPropertyValue("touch-action") || (/touch-action:\s*none/.test(c.svg.getAttribute("style") ?? "") ? "none" : "");
    expect(v).toBe("none");
  });

  it("pointerdown on a knot circle is default-prevented (no text selection starts)", () => {
    const c = setup();
    const k = knot(1);
    const notPrevented = fireEvent.pointerDown(k, { pointerId: 1, ...c.client(num(k, "cx"), num(k, "cy")) });
    expect(notPrevented).toBe(false);
  });

  it("pointerdown on a handle circle (in and out) is default-prevented", () => {
    const c = setup();
    select(c, 1);
    for (const h of [hIn()!, hOut()!]) {
      const notPrevented = fireEvent.pointerDown(h, { pointerId: 1, ...c.client(num(h, "cx"), num(h, "cy")) });
      expect(notPrevented).toBe(false);
      fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(num(h, "cx"), num(h, "cy")) });
    }
  });

  it("pointer capture is set on the svg (not on the circle) when a handle is pressed", () => {
    const proto = Element.prototype as unknown as Record<string, unknown>;
    const saved = { set: proto.setPointerCapture, rel: proto.releasePointerCapture, has: proto.hasPointerCapture };
    const targets: Element[] = [];
    proto.setPointerCapture = function (this: Element) { targets.push(this); };
    proto.releasePointerCapture = function () {};
    proto.hasPointerCapture = function () { return false; };
    try {
      const c = setup();
      select(c, 1);
      targets.length = 0;
      const h = hOut()!;
      fireEvent.pointerDown(h, { pointerId: 1, ...c.client(num(h, "cx"), num(h, "cy")) });
      expect(targets.length).toBeGreaterThan(0);
      expect(targets.every((t) => t === c.svg)).toBe(true);
      fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(num(h, "cx"), num(h, "cy")) });
    } finally {
      for (const [k, v] of [["setPointerCapture", saved.set], ["releasePointerCapture", saved.rel], ["hasPointerCapture", saved.has]] as const)
        if (v === undefined) delete proto[k]; else proto[k] = v;
    }
  });
});
