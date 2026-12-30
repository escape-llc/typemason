import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { parse } from "yaml";
import { ToolcribProvider } from "#toolcrib";
import type { Inspected } from "@core/index.ts";
import { GlyphEditor } from "./GlyphEditor.tsx";
import { foundryFiles, glyphSource, loadFoundry } from "../foundry.ts";

/*
 * Independent tests for issue #161 (Use default; every refusal gives a specific reason), laws PR07 to PR13, from the contract
 * ("C2. Editor" and the addendum). Written without reading GlyphEditor's new code.
 *
 * `inspectSource` is wired to the REAL sample foundry the way App.tsx must do it after PR12: the edited text replaces the glyph's file;
 * when the Font binds, the real Inspected comes back; when the edited files load but cannot be bound, an Inspected with NO instances whose
 * `diagnostics` hold the load/bind errors comes back (never null). The expected error texts are the error diagnostics that loadFoundry of
 * the edited files has over loadFoundry of the unedited ones (messages), not output of the editor.
 * Font arcs, glyph j (instance hook: Part hook, `with` has length and radius; dot: Part tittle, no `with`); glyph question (instance top: Part arc,
 * `radius` has no default); glyph C (stub inspection) for handle drags and Make smooth.
 *
 * Expected numbers are hand arithmetic (arcs regular: x_height 520, stem 87.36, r 182): hook radius default 0.35 * x_height = 182.00;
 * radius as written `r + stem / 2` = 225.68; length as written 486.60 (see the #153 tests).
 *
 * READINGS (choices the contract leaves open):
 *  R1 (PR07) The button is found by role button and the exact accessible name `Use default for <instance> <param>`.
 *  R2 (PR08) "text" is the param's text field value, "value" is the `param-value-<instance>-<param>` cell, as in the #153 tests.
 *  R3 (PR09/PR11) "names the glyph, instance and param" is read as the alert text containing all three; "includes the text of each error"
 *     is read as containing each added diagnostic's `message`.
 *  R4 (PR11) Handle drags and Make smooth are tested on a stub (glyph C, a fake inspection that reports whatever the text says) because the real
 *     foundry has no handle drag that bind refuses. The stub follows PR12: no instances, an error diagnostic.
 *  R5 (PR13) A stub that still returns null for an edited text (the pre-#161 interface) must not leave the editor silent: some non-empty alert shows.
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

type SaveResult = { ok: true } | { ok: false; errors: string[] };
const FILES = foundryFiles();
const need = (glyph: string) => {
  const f = glyphSource(FILES, glyph);
  if (!f) throw new Error(`vacuous: no source file for glyph ${glyph}`);
  return f;
};
const J = need("j").text;
const Q = need("question").text;

const ZERO = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
/** What App's inspectSource must return per PR12. */
function inspectLikeApp(glyph: string) {
  const file = need(glyph);
  return (text: string, master: string): Inspected => {
    const loaded = loadFoundry(FILES.map((f) => (f === file ? { ...f, text } : f)));
    const ins = loaded.inspect("arcs", glyph, master);
    if (ins) return ins;
    return { instances: [], trims: [], attaches: [], diagnostics: loaded.diagnostics.filter((d) => d.severity === "error"), bbox: ZERO, advance: 0, lsb: 0, rsb: 0, anchors: {}, scope: {} };
  };
}
/** The error messages that editing the glyph's file adds, found by loading both file sets. */
function addedErrors(glyph: string, edited: string, master = "regular"): string[] {
  const file = need(glyph);
  const msgs = (text: string) => {
    const l = loadFoundry(FILES.map((f) => (f === file ? { ...f, text } : f)));
    return [...l.diagnostics, ...(l.inspect("arcs", glyph, master)?.diagnostics ?? [])].filter((d) => d.severity === "error").map((d) => d.message);
  };
  const before = new Set(msgs(file.text));
  const added = [...new Set(msgs(edited))].filter((m) => !before.has(m));
  if (added.length === 0) throw new Error("vacuous: the edit adds no error, so there is nothing to look for in the message");
  return added;
}

function setup(o: { glyph?: string; inspect?: (t: string, m: string) => Inspected | null } = {}) {
  const glyph = o.glyph ?? "j";
  const file = need(glyph);
  const inspectSource = vi.fn(o.inspect ?? inspectLikeApp(glyph));
  const save = vi.fn<(t: string) => Promise<SaveResult>>(async () => ({ ok: true }));
  render(
    <ToolcribProvider>
      <GlyphEditor font="arcs" glyph={glyph} masters={["regular"]} source={file.text} inspectSource={inspectSource} save={save} onClose={vi.fn()} />
    </ToolcribProvider>,
  );
  return { inspectSource, save };
}

const field = (inst: string, param: string) => screen.getByRole("textbox", { name: `${inst} ${param}` }) as HTMLInputElement;
const cell = (inst: string, param: string) => screen.getByTestId(`param-value-${inst}-${param}`);
const flag = (inst: string, param: string) => cell(inst, param).closest("[data-default]")!.getAttribute("data-default");
const useDefault = (inst: string, param: string) => screen.queryByRole("button", { name: `Use default for ${inst} ${param}` });
const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const off = (b: HTMLElement) => (b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true";
const status = () => screen.getByTestId("edit-status").textContent;
const alerts = () => screen.queryAllByRole("alert").filter((a) => !a.hasAttribute("data-ai-testid"));
const alertText = () => alerts().map((a) => a.textContent ?? "").join(" | ");
const click = (el: HTMLElement | null) => { if (!el) throw new Error("vacuous: button not found"); fireEvent.click(el); };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lastText = (m: { mock: { calls: any[][] } }) => m.mock.calls[m.mock.calls.length - 1]![0] as string;
const type = (el: HTMLInputElement, v: string) => fireEvent.change(el, { target: { value: v } });
const enter = (el: HTMLElement) => fireEvent.keyDown(el, { key: "Enter", code: "Enter" });
type Use = { id: string; with?: Record<string, unknown> };
const uses = (text: string): Use[] => (parse(text) as { spec: { use: Use[] } }).spec.use;

const GIVEN = ["length", "radius"];
const DEFAULTS = ["turn", "weight", "tail"];

describe("PR07: a Use default button on each given row, none on default rows", () => {
  it("j hook: buttons for length and radius, none for turn, weight or tail", () => {
    setup();
    for (const p of GIVEN) { expect(flag("hook", p)).toBe("false"); expect(useDefault("hook", p)).not.toBeNull(); }
    for (const p of DEFAULTS) { expect(flag("hook", p)).toBe("true"); expect(useDefault("hook", p)).toBeNull(); }
  });
  it("the dot (no `with`) has none, and there are exactly two such buttons on the page", () => {
    setup();
    expect(screen.queryAllByRole("button", { name: /^Use default for dot / })).toHaveLength(0);
    expect(screen.queryAllByRole("button", { name: /^Use default for / })).toHaveLength(2);
  });
});

describe("PR08: Use default commits at once, as one history entry", () => {
  it("j hook radius: Unsaved changes, default row with the part's default text and value", () => {
    setup();
    click(useDefault("hook", "radius"));
    expect(status()).toBe("Unsaved changes");
    expect(off(btn("Undo"))).toBe(false);
    expect(flag("hook", "radius")).toBe("true");
    expect(field("hook", "radius").value).toBe("0.35 * x_height");
    expect(cell("hook", "radius").textContent).toBe((0.35 * 520).toFixed(2));
    expect(cell("hook", "radius").textContent).toBe("182.00");
    expect(useDefault("hook", "radius")).toBeNull();
    expect(alerts()).toHaveLength(0);
  });
  it("one Undo restores the given text and value", () => {
    setup();
    click(useDefault("hook", "radius"));
    click(btn("Undo"));
    expect(flag("hook", "radius")).toBe("false");
    expect(field("hook", "radius").value).toBe("r + stem / 2");
    expect(cell("hook", "radius").textContent).toBe("225.68");
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(useDefault("hook", "radius")).not.toBeNull();
  });
  it("Save writes the source without the entry", async () => {
    const { save } = setup();
    click(useDefault("hook", "radius"));
    click(btn("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const want = J.replace(", radius: r + stem / 2 }", " }");
    expect(want).not.toBe(J);
    expect(lastText(save)).toBe(want);
  });
  it("the first entry too: length goes, radius stays", async () => {
    const { save } = setup();
    click(useDefault("hook", "length"));
    expect(flag("hook", "length")).toBe("true");
    expect(flag("hook", "radius")).toBe("false");
    click(btn("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(uses(lastText(save))[0]!.with).toEqual({ radius: "r + stem / 2" });
  });
});

describe("PR10: removing the last given param leaves no `with`", () => {
  it("j hook: both buttons in turn, then every row shows default and the saved source has no `with` on hook", async () => {
    const { save } = setup();
    click(useDefault("hook", "radius"));
    click(useDefault("hook", "length"));
    for (const p of [...GIVEN, ...DEFAULTS]) expect(flag("hook", p)).toBe("true");
    expect(screen.queryAllByRole("button", { name: /^Use default for / })).toHaveLength(0);
    click(btn("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const text = lastText(save);
    expect("with" in uses(text)[0]!).toBe(false);
    expect(text).not.toMatch(/with:\s*\{\s*\}/);
    expect(text).toBe(J.replace("with: { length: x_height - descender - r - stem / 2 - hairline / 2 + overshoot, radius: r + stem / 2 }, ", ""));
  });
  it("two Undos return to the saved state", () => {
    setup();
    click(useDefault("hook", "radius"));
    click(useDefault("hook", "length"));
    click(btn("Undo"));
    click(btn("Undo"));
    expect(status()).toBe("Saved");
    expect(flag("hook", "length")).toBe("false");
    expect(flag("hook", "radius")).toBe("false");
  });
});

describe("PR09 + PR11: a refused Use default records nothing and says why", () => {
  it("question top radius (Part arc: no default): alert names glyph, instance, param and holds each error bind adds", () => {
    const edited = Q.replace("with: { radius: ry, start: 0 - 45", "with: { start: 0 - 45");
    expect(edited).not.toBe(Q);
    const added = addedErrors("question", edited);
    const { save } = setup({ glyph: "question" });
    expect(flag("top", "radius")).toBe("false");
    click(useDefault("top", "radius"));
    const text = alertText();
    expect(alerts()).toHaveLength(1);
    for (const part of ["question", "top", "radius", ...added]) expect(text).toContain(part);
    expect(text).not.toContain("refuses to build");
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(flag("top", "radius")).toBe("false");
    expect(save).not.toHaveBeenCalled();
  });
});

describe("PR11: a refused param edit shows the errors the edit adds", () => {
  it("j hook length `300`: the alert holds glyph, instance, param, text and each added error; no generic wording", () => {
    const edited = J.replace("length: x_height - descender - r - stem / 2 - hairline / 2 + overshoot,", "length: 300,");
    expect(edited).not.toBe(J);
    const added = addedErrors("j", edited);
    const { save } = setup();
    type(field("hook", "length"), "300");
    enter(field("hook", "length"));
    const text = alertText();
    expect(alerts()).toHaveLength(1);
    for (const part of ["j", "hook", "length", "300", ...added]) expect(text).toContain(part);
    expect(text).not.toContain("refuses to build");
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
  it("blur gives the same message", () => {
    const edited = J.replace("length: x_height - descender - r - stem / 2 - hairline / 2 + overshoot,", "length: 300,");
    const added = addedErrors("j", edited);
    setup();
    type(field("hook", "length"), "300");
    fireEvent.blur(field("hook", "length"));
    for (const part of ["j", "hook", "length", "300", ...added]) expect(alertText()).toContain(part);
  });
});

// ---- handle drags and Make smooth, on a stub (glyph C)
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
          - { name: b, at: [100, 40], dir: 0, width: 10, tension: 0.5, in: { turn: 20 }, out: { turn: 20 } }
          - { name: c, at: [150, 80], dir: 0, width: 10 }
  spacing: { left: round, right: open }
`;
const BB = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
const BIND_ERROR = "stub bind error: the Font cannot be bound with this edit";
const stubIns = (diagnostics: Inspected["diagnostics"], withInstances: boolean): Inspected => ({
  instances: withInstances ? [{
    id: "s1", part: "spline", kind: "stroke", closed: false, params: {}, paramRows: [], tension: 0.5,
    knots: [
      { name: "a", at: [0, 0], dir: 0, width: 10, tension: 0.5, handleOut: [30, 0] },
      { name: "b", at: [100, 40], dir: 0, width: 10, tension: 0.5, in: { turn: 20 }, out: { turn: 20 }, handleIn: [70, 40], handleOut: [130, 40] },
      { name: "c", at: [150, 80], dir: 0, width: 10, handleIn: [120, 80] },
    ],
    ports: [], outline: [{ id: "s1.0", start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] }], bbox: BB, pointCount: 6, segmentTypes: [["line"]],
  }] : [],
  trims: [], attaches: [], diagnostics, bbox: BB, advance: 640, lsb: 50, rsb: 30, anchors: {}, scope: {},
} as unknown as Inspected);
const bindError = { severity: "error", message: BIND_ERROR, doc: "Font/arcs", path: "", text: "", span: undefined } as unknown as Inspected["diagnostics"][number];
/** PR12 shape: the unedited text inspects; any edit gives no instances and the bind error. */
const refusing = (t: string): Inspected => (t === SRC ? stubIns([], true) : stubIns([bindError], false));
/** The pre-#161 shape: null for an edit. */
const nulling = (t: string): Inspected | null => (t === SRC ? stubIns([], true) : null);

function setupC(inspect: (t: string, m: string) => Inspected | null) {
  const inspectSource = vi.fn(inspect);
  const save = vi.fn<(t: string) => Promise<SaveResult>>(async () => ({ ok: true }));
  render(
    <ToolcribProvider>
      <GlyphEditor font="arcs" glyph="C" masters={["regular"]} source={SRC} inspectSource={inspectSource} save={save} onClose={vi.fn()} />
    </ToolcribProvider>,
  );
  const svg = screen.getByRole("img", { name: "C regular" });
  const [vx, vy, vw, vh] = svg.getAttribute("viewBox")!.split(/\s+/).map(Number) as [number, number, number, number];
  svg.getBoundingClientRect = () => ({ left: 10, top: 20, width: vw * 2, height: vh * 2, right: 10 + vw * 2, bottom: 20 + vh * 2, x: 10, y: 20, toJSON() {} }) as DOMRect;
  const client = (fx: number, fy: number) => ({ clientX: 10 + (fx - vx) * 2, clientY: 20 + (-fy - vy) * 2 });
  return { svg, client, save };
}
const num = (el: Element, a: string) => Number(el.getAttribute(a));
function selectKnot(c: ReturnType<typeof setupC>, i: number) {
  const k = screen.getByTestId(`edit-knot-s1-${i}`);
  const p = c.client(num(k, "cx"), num(k, "cy"));
  fireEvent.pointerDown(k, { pointerId: 1, ...p });
  fireEvent.pointerUp(c.svg, { pointerId: 1, ...p });
}
function dragOut(c: ReturnType<typeof setupC>, x: number, y: number) {
  const h = screen.getByTestId("edit-handle-out");
  fireEvent.pointerDown(h, { pointerId: 1, ...c.client(num(h, "cx"), num(h, "cy")) });
  fireEvent.pointerMove(c.svg, { pointerId: 1, ...c.client(x, y) });
  fireEvent.pointerUp(c.svg, { pointerId: 1, ...c.client(x, y) });
}

describe("PR11: a refused handle drag or Make smooth shows the error bind adds", () => {
  it("handle drag: the alert holds the bind error and names what was edited; nothing recorded", () => {
    const c = setupC(refusing);
    selectKnot(c, 0);
    dragOut(c, 0, 60);
    expect(alerts()).toHaveLength(1);
    expect(alertText()).toContain(BIND_ERROR);
    expect(alertText()).not.toContain("refuses to build");
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
    expect(c.save).not.toHaveBeenCalled();
  });
  it("Make smooth: the same", () => {
    const c = setupC(refusing);
    selectKnot(c, 1);
    click(btn("Make smooth"));
    expect(alerts()).toHaveLength(1);
    expect(alertText()).toContain(BIND_ERROR);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });
});

describe("PR13: no refusal shows an empty message", () => {
  it("handle drag, when inspectSource still returns null for the edit: a non-empty alert shows and nothing is recorded", () => {
    const c = setupC(nulling);
    selectKnot(c, 0);
    dragOut(c, 0, 60);
    expect(alerts()).toHaveLength(1);
    expect(alertText().trim().length).toBeGreaterThan(0);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });
  it("Make smooth, null for the edit: a non-empty alert", () => {
    const c = setupC(nulling);
    selectKnot(c, 1);
    click(btn("Make smooth"));
    expect(alerts()).toHaveLength(1);
    expect(alertText().trim().length).toBeGreaterThan(0);
    expect(status()).toBe("Saved");
  });
  it("param edit and Use default, null for the edit: a non-empty alert naming glyph, instance and param", () => {
    setup({ inspect: (t, m) => (t === J ? inspectLikeApp("j")(t, m) : null) });
    type(field("hook", "length"), "300");
    enter(field("hook", "length"));
    expect(alerts()).toHaveLength(1);
    for (const part of ["j", "hook", "length"]) expect(alertText()).toContain(part);
    cleanup();
    setup({ inspect: (t, m) => (t === J ? inspectLikeApp("j")(t, m) : null) });
    click(useDefault("hook", "radius"));
    expect(alerts()).toHaveLength(1);
    for (const part of ["j", "hook", "radius"]) expect(alertText()).toContain(part);
    expect(status()).toBe("Saved");
  });
});
