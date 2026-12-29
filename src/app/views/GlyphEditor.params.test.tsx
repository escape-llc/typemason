import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphEditor } from "./GlyphEditor.tsx";
import { foundryFiles, glyphSource, loadFoundry } from "../foundry.ts";

/*
 * Independent tests for issue #153 (editor part), laws PE10 to PE16, from the contract's "C3. Editor" section. Written without reading
 * GlyphEditor. The editor is wired to the REAL sample foundry the way App.tsx does it: `inspectSource` swaps the edited text into the
 * glyph's file and inspects through loadFoundry, so an edit that bind refuses makes `inspectSource` return null.
 * Font arcs, glyph j (instance hook: Part hook with params length, radius, turn, weight, tail; instance dot: Part tittle).
 *
 * Expected numbers are hand arithmetic (arcs regular: x_height 520, descender -218.4, stem 87.36, hairline 75.1296, overshoot 11.44,
 * width 260, r 182):
 *   hook length = 520 + 218.4 - 182 - 43.68 - 37.5648 + 11.44 = 486.5952 -> "486.60"   hook radius = 182 + 43.68 = 225.68 -> "225.68"
 *   hook turn default 90 -> "90.00"   weight default stem -> "87.36"   tail default hairline 75.1296 -> "75.13"
 *   radius typed as `r` -> 182 -> "182.00";   turn typed 80 -> "80.00"
 *
 * READINGS (choices the contract leaves open):
 *  R1 (PE10) The `data-default` attribute is read from the value element or its closest ancestor carrying one (the row).
 *  R2 (PE10) "A default row shows the word default": the row's text contains "default"; a given row's text does not.
 *  R3 (PE11) "the drawing shows the result" is read as the hook outline path's `d` changing.
 *  R4 (PE12) Commit is Enter or blur (fireEvent keyDown Enter / blur). Undo is the button named "Undo", Save the button named "Save".
 *  R5 (PE14) "names glyph, instance, param and text" is read as the alert text containing j, hook, length and 300.
 *  R6 (PE16) The bold master's expected stem is read from the inspected scope of that master (a flavor number, not paramRows).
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
const SOURCES: Record<string, string> = {};
const sourceOf = (glyph: string): string => {
  const f = glyphSource(FILES, glyph);
  if (!f) throw new Error(`vacuous: no source file for glyph ${glyph}`);
  return (SOURCES[glyph] ??= f.text);
};
const J = sourceOf("j");

function setup(o: { glyph?: string; masters?: string[] } = {}) {
  const glyph = o.glyph ?? "j";
  const file = glyphSource(FILES, glyph)!;
  const inspectSource = vi.fn((text: string, master: string) =>
    loadFoundry(FILES.map((f) => (f === file ? { ...f, text } : f))).inspect("arcs", glyph, master));
  const save = vi.fn<(t: string) => Promise<SaveResult>>(async () => ({ ok: true }));
  const onClose = vi.fn();
  render(
    <ToolcribProvider>
      <GlyphEditor font="arcs" glyph={glyph} masters={o.masters ?? ["regular"]} source={file.text} inspectSource={inspectSource} save={save} onClose={onClose} />
    </ToolcribProvider>,
  );
  return { inspectSource, save, onClose };
}

const field = (inst: string, param: string) => screen.getByRole("textbox", { name: `${inst} ${param}` }) as HTMLInputElement;
const cell = (inst: string, param: string) => screen.getByTestId(`param-value-${inst}-${param}`);
const flag = (inst: string, param: string) => cell(inst, param).closest("[data-default]")!;
const btn = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
const off = (b: HTMLElement) => (b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true";
const status = () => screen.getByTestId("edit-status").textContent;
const alerts = () => screen.queryAllByRole("alert").filter((a) => !a.hasAttribute("data-ai-testid"));
const hookD = () => screen.getByRole("img", { name: "j regular" }).querySelector('path[data-part="hook"]:not([fill="none"])')!.getAttribute("d");
const type = (el: HTMLInputElement, v: string) => fireEvent.change(el, { target: { value: v } });
const enter = (el: HTMLElement) => fireEvent.keyDown(el, { key: "Enter", code: "Enter" });
const escape = (el: HTMLElement) => fireEvent.keyDown(el, { key: "Escape", code: "Escape" });
const boldItem = () => ["radio", "button"].map((r) => screen.queryAllByRole(r, { name: "bold" })[0]).find(Boolean)!;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lastText = (m: { mock: { calls: any[][] } }) => m.mock.calls[m.mock.calls.length - 1]![0] as string;

describe("PE10: a row per param under each part row", () => {
  it("hook has five rows in the Part's order, each with a named text field holding the expression", () => {
    setup();
    const ids = screen.getAllByTestId(/^param-value-hook-/).map((e) => e.getAttribute("data-testid"));
    expect(ids).toEqual(["length", "radius", "turn", "weight", "tail"].map((p) => `param-value-hook-${p}`));
    expect(field("hook", "length").value).toBe("x_height - descender - r - stem / 2 - hairline / 2 + overshoot");
    expect(field("hook", "radius").value).toBe("r + stem / 2");
    expect(field("hook", "turn").value).toBe("90");
    expect(field("hook", "weight").value).toBe("stem");
    expect(field("hook", "tail").value).toBe("hairline");
  });
  it("each row shows its value for the master, to two decimals", () => {
    setup();
    expect(cell("hook", "length").textContent).toBe("486.60");
    expect(cell("hook", "radius").textContent).toBe("225.68");
    expect(cell("hook", "turn").textContent).toBe("90.00");
    expect(cell("hook", "weight").textContent).toBe("87.36");
    expect(cell("hook", "tail").textContent).toBe("75.13");
  });
  it("defaults are flagged: data-default true and the word `default`; given rows are false and do not say it", () => {
    setup();
    for (const p of ["turn", "weight", "tail"]) {
      expect(flag("hook", p).getAttribute("data-default")).toBe("true");
      expect(flag("hook", p).textContent).toContain("default");
    }
    for (const p of ["length", "radius"]) {
      expect(flag("hook", p).getAttribute("data-default")).toBe("false");
      expect(flag("hook", p).textContent).not.toContain("default");
    }
  });
  it("the dot's Part also gets rows (all defaults), and a knots param gets none (glyph C, spline)", () => {
    setup();
    const dot = screen.getAllByTestId(/^param-value-dot-/);
    expect(dot.length).toBeGreaterThan(0);
    for (const d of dot) expect(d.closest("[data-default]")!.getAttribute("data-default")).toBe("true");
    cleanup();
    setup({ glyph: "C" });
    expect(screen.queryAllByTestId(/^param-value-body-/)).toHaveLength(0);
    expect(screen.queryAllByRole("textbox", { name: /^body / })).toHaveLength(0);
  });
});

describe("PE11: typing previews and records nothing", () => {
  it("radius `r`: the hook outline and the value change; Undo stays off, status stays Saved, nothing saved", () => {
    const { save } = setup();
    const before = hookD();
    type(field("hook", "radius"), "r");
    expect(hookD()).not.toBe(before);
    expect(cell("hook", "radius").textContent).toBe("182.00");
    expect(off(btn("Undo"))).toBe(true);
    expect(status()).toBe("Saved");
    expect(field("hook", "radius").value).toBe("r");
    expect(save).not.toHaveBeenCalled();
  });
  it("a text that does not plan previews nothing (the old value stays) and records nothing", () => {
    setup();
    const before = hookD();
    type(field("hook", "radius"), "r +");
    expect(hookD()).toBe(before);
    expect(cell("hook", "radius").textContent).toBe("225.68");
    expect(off(btn("Undo"))).toBe(true);
    expect(status()).toBe("Saved");
  });
  it("a text that makes bind refuse previews nothing: the drawing stays", () => {
    setup();
    const before = hookD();
    type(field("hook", "length"), "300");
    expect(hookD()).toBe(before);
    expect(off(btn("Undo"))).toBe(true);
    expect(status()).toBe("Saved");
  });
});

describe("PE12: Enter or leaving the field commits one history entry", () => {
  it("Enter: Unsaved changes, Undo on, Save writes the new text into j.yaml's `with`", async () => {
    const { save } = setup();
    type(field("hook", "radius"), "r");
    enter(field("hook", "radius"));
    expect(status()).toBe("Unsaved changes");
    expect(off(btn("Undo"))).toBe(false);
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(lastText(save)).toBe(J.replace("radius: r + stem / 2 }", "radius: r }"));
  });
  it("blur commits the same way", async () => {
    const { save } = setup();
    type(field("hook", "radius"), "r");
    fireEvent.blur(field("hook", "radius"));
    expect(status()).toBe("Unsaved changes");
    expect(off(btn("Undo"))).toBe(false);
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(lastText(save)).toContain("radius: r }");
  });
  it("it is exactly one history entry: one Undo returns to Saved with the old text in the field and in the drawing", () => {
    setup();
    const before = hookD();
    type(field("hook", "radius"), "r");
    enter(field("hook", "radius"));
    fireEvent.click(btn("Undo"));
    expect(field("hook", "radius").value).toBe("r + stem / 2");
    expect(cell("hook", "radius").textContent).toBe("225.68");
    expect(hookD()).toBe(before);
    expect(status()).toBe("Saved");
    expect(off(btn("Undo"))).toBe(true);
  });
  it("committing the text already there records nothing (also with stray spaces)", () => {
    setup();
    type(field("hook", "radius"), "  r + stem / 2 ");
    enter(field("hook", "radius"));
    fireEvent.blur(field("hook", "radius"));
    expect(off(btn("Undo"))).toBe(true);
    expect(status()).toBe("Saved");
  });
});

describe("PE13: Escape puts the committed text back", () => {
  it("the field, the value and the drawing return; nothing recorded", () => {
    setup();
    const before = hookD();
    type(field("hook", "radius"), "r");
    expect(hookD()).not.toBe(before);
    escape(field("hook", "radius"));
    expect(field("hook", "radius").value).toBe("r + stem / 2");
    expect(cell("hook", "radius").textContent).toBe("225.68");
    expect(hookD()).toBe(before);
    expect(off(btn("Undo"))).toBe(true);
    expect(status()).toBe("Saved");
  });
  it("after a commit, Escape goes back to the committed text, not the original", () => {
    setup();
    type(field("hook", "radius"), "r");
    enter(field("hook", "radius"));
    type(field("hook", "radius"), "stem");
    escape(field("hook", "radius"));
    expect(field("hook", "radius").value).toBe("r");
    expect(cell("hook", "radius").textContent).toBe("182.00");
  });
});

describe("PE14: a commit that does not plan, or adds an error, is refused", () => {
  it("hook length 300 (a bare number is a ratio, not a length; bind refuses): an alert naming j, hook, length, 300", () => {
    const { save } = setup();
    type(field("hook", "length"), "300");
    enter(field("hook", "length"));
    const a = alerts();
    expect(a).toHaveLength(1);
    for (const part of ["j", "hook", "length", "300"]) expect(a[0]!.textContent).toContain(part);
    expect(off(btn("Undo"))).toBe(true);
    expect(status()).toBe("Saved");
    expect(field("hook", "length").value).toBe("300");
    expect(save).not.toHaveBeenCalled();
  });
  it("blur refuses the same way", () => {
    setup();
    type(field("hook", "length"), "300");
    fireEvent.blur(field("hook", "length"));
    expect(alerts()).toHaveLength(1);
    expect(off(btn("Undo"))).toBe(true);
    expect(status()).toBe("Saved");
  });
  it("text that is not an expression (`r +`) is refused with an alert naming the instance, param and text", () => {
    setup();
    type(field("hook", "radius"), "r +");
    enter(field("hook", "radius"));
    const a = alerts();
    expect(a).toHaveLength(1);
    for (const part of ["j", "hook", "radius", "r +"]) expect(a[0]!.textContent).toContain(part);
    expect(off(btn("Undo"))).toBe(true);
    expect(status()).toBe("Saved");
    expect(field("hook", "radius").value).toBe("r +");
  });
  it("empty text is refused and the field keeps what was typed", () => {
    setup();
    type(field("hook", "radius"), "");
    enter(field("hook", "radius"));
    expect(alerts()).toHaveLength(1);
    expect(off(btn("Undo"))).toBe(true);
    expect(status()).toBe("Saved");
  });
  it("a good commit afterwards works (the refusal left nothing behind)", () => {
    setup();
    type(field("hook", "length"), "300");
    enter(field("hook", "length"));
    type(field("hook", "radius"), "r");
    enter(field("hook", "radius"));
    expect(status()).toBe("Unsaved changes");
    expect(cell("hook", "radius").textContent).toBe("182.00");
  });
});

describe("PE15: committing a default param writes it into `with`", () => {
  it("hook turn to 80: written as `turn: 80`, the row stops being a default, value 80.00", async () => {
    const { save } = setup();
    expect(flag("hook", "turn").getAttribute("data-default")).toBe("true");
    type(field("hook", "turn"), "80");
    expect(flag("hook", "turn").getAttribute("data-default")).toBe("true");
    enter(field("hook", "turn"));
    expect(flag("hook", "turn").getAttribute("data-default")).toBe("false");
    expect(cell("hook", "turn").textContent).toBe("80.00");
    expect(field("hook", "turn").value).toBe("80");
    fireEvent.click(btn("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(lastText(save)).toBe(J.replace("radius: r + stem / 2 }", "radius: r + stem / 2, turn: 80 }"));
  });
  it("Undo makes it a default again", () => {
    setup();
    type(field("hook", "turn"), "80");
    enter(field("hook", "turn"));
    fireEvent.click(btn("Undo"));
    expect(flag("hook", "turn").getAttribute("data-default")).toBe("true");
    expect(field("hook", "turn").value).toBe("90");
    expect(cell("hook", "turn").textContent).toBe("90.00");
  });
});

describe("PE16: changing master updates the values and keeps the texts", () => {
  it("regular -> bold: weight value follows the bold stem, texts unchanged", () => {
    setup({ masters: ["regular", "bold"] });
    const regularWeight = cell("hook", "weight").textContent;
    const texts = ["length", "radius", "turn", "weight", "tail"].map((p) => field("hook", p).value);
    const boldStem = loadFoundry(FILES).inspect("arcs", "j", "bold")!.scope["stem"]!;
    fireEvent.click(boldItem());
    expect(cell("hook", "weight").textContent).toBe(boldStem.toFixed(2));
    expect(cell("hook", "weight").textContent).not.toBe(regularWeight);
    expect(["length", "radius", "turn", "weight", "tail"].map((p) => field("hook", p).value)).toEqual(texts);
  });
  it("a committed edit survives the master change", () => {
    setup({ masters: ["regular", "bold"] });
    type(field("hook", "radius"), "r");
    enter(field("hook", "radius"));
    fireEvent.click(boldItem());
    expect(field("hook", "radius").value).toBe("r");
    expect(status()).toBe("Unsaved changes");
  });
});
