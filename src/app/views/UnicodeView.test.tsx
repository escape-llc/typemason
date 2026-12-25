import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import type { CodepointEntry } from "@core/index.ts";
import { UnicodeView } from "./UnicodeView.tsx";

/*
 * Contract: issue #94 "App chrome and Unicode page refactor", points 2 to 5. Expected values are the contract text and hand counts.
 * Assumptions about what toolcrib renders (the implementer must satisfy them through toolcrib's Accordion):
 *  - each accordion header is a button (the Accordion trigger) whose accessible name contains the group label and its counts
 *    "<n> built, <n> error, <n> missing", has aria-expanded true/false, and contains an svg.lucide (the group icon);
 *  - a collapsed section's cells are not reachable by role (hidden), so queryByRole("button", {name}) is null.
 * Cells: a <button> named "<char> U+XXXX <status>"; built and missing carry no svg, error has svg.lucide-circle-alert (owner ruling 2026-12-25);
 * the char and the U+XXXX label are two separate elements. A missing cell is disabled. No data-testid="unicode-detail", no "Open glyph" button.
 */
afterEach(cleanup);

const e = (codepoint: number, cls: CodepointEntry["class"], glyph: string, status: CodepointEntry["status"]): CodepointEntry =>
  ({ codepoint, char: String.fromCodePoint(codepoint), class: cls, glyph, status });
// Uppercase: A missing, B built (glyph B), C error (glyph C) -> "1 built, 1 error, 1 missing". Digits: 1 built (glyph one), 2 missing -> "1 built, 0 error, 1 missing".
const arcs = [e(0x41, "letter-upper", "", "missing"), e(0x42, "letter-upper", "B", "built"), e(0x43, "letter-upper", "C", "error"), e(0x31, "digit", "one", "built"), e(0x32, "digit", "", "missing"), e(0x2c, "punctuation", "comma", "built")];
const straight = [e(0x44, "letter-upper", "D", "built")];

function show(onOpenGlyph = vi.fn()) {
  render(<ToolcribProvider><UnicodeView fonts={["arcs", "straight"]} codepoints={{ arcs, straight }} onOpenGlyph={onOpenGlyph} /></ToolcribProvider>);
  return onOpenGlyph;
}
const header = (label: RegExp) => screen.getAllByRole("button", { name: label }).find((b) => b.hasAttribute("aria-expanded"))!;
const cell = (name: string) => screen.getByRole("button", { name });

describe("UnicodeView accordion", () => {
  it("has one section per non-empty group with label and counts in the header, plus an icon", () => {
    show();
    const upper = header(/Uppercase letters/), digits = header(/Digits/);
    expect(upper.textContent).toContain("1 built, 1 error, 1 missing");
    expect(digits.textContent).toContain("1 built, 0 error, 1 missing");
    expect(upper.querySelector("svg.lucide")).not.toBeNull();
    expect(digits.querySelector("svg.lucide")).not.toBeNull();
    expect(screen.queryAllByRole("button").filter((b) => b.hasAttribute("aria-expanded") && /Lowercase/.test(b.textContent ?? ""))).toHaveLength(0);
  });

  it("opens every section by default", () => {
    show();
    expect(header(/Uppercase letters/).getAttribute("aria-expanded")).toBe("true");
    expect(header(/Digits/).getAttribute("aria-expanded")).toBe("true");
    expect(cell("B U+0042 built")).toBeTruthy();
    expect(cell("1 U+0031 built")).toBeTruthy();
  });

  it("collapsing one section hides its cells and leaves the others (and reopens)", async () => {
    show();
    fireEvent.click(header(/Uppercase letters/));
    expect(header(/Uppercase letters/).getAttribute("aria-expanded")).toBe("false");
    // The Accordion unmounts a closed panel only after its close animation, so wait for it.
    await waitFor(() => expect(screen.queryByRole("button", { name: "B U+0042 built" })).toBeNull());
    await waitFor(() => expect(screen.queryByRole("button", { name: "C U+0043 error" })).toBeNull());
    expect(header(/Digits/).getAttribute("aria-expanded")).toBe("true");
    expect(cell("1 U+0031 built")).toBeTruthy();
    fireEvent.click(header(/Uppercase letters/));
    expect(await screen.findByRole("button", { name: "B U+0042 built" })).toBeTruthy();
  });
});

describe("UnicodeView cells", () => {
  // Owner ruling (issue #94, 2026-12-25): built and missing tiles carry no icon; the error tile keeps lucide-circle-alert.
  it("built and missing tiles contain no svg", () => {
    show();
    expect(cell("B U+0042 built").querySelector("svg")).toBeNull();
    expect(cell("1 U+0031 built").querySelector("svg")).toBeNull();
    expect(cell("A U+0041 missing").querySelector("svg")).toBeNull();
    expect(cell("2 U+0032 missing").querySelector("svg")).toBeNull();
  });

  it("the error tile keeps its alert icon (decorative), and no check or dashed circle", () => {
    show();
    const c = cell("C U+0043 error");
    expect(c.querySelector("svg.lucide-circle-alert")).not.toBeNull();
    expect(c.querySelector("svg.lucide-check, svg.lucide-circle-dashed")).toBeNull();
    expect(c.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("every tile shows the character first and the U+XXXX label second, in two separate elements", () => {
    show();
    for (const [name, ch, label] of [["B U+0042 built", "B", "U+0042"], ["A U+0041 missing", "A", "U+0041"], ["C U+0043 error", "C", "U+0043"]] as const) {
      const c = cell(name);
      const texts = Array.from(c.querySelectorAll("*")).filter((el) => el.children.length === 0 && (el.textContent ?? "").trim() !== "");
      const charEl = texts.find((el) => el.textContent!.trim() === ch)!;
      const codeEl = texts.find((el) => el.textContent!.trim() === label)!;
      expect(charEl, name).toBeTruthy();
      expect(codeEl, name).toBeTruthy();
      expect(charEl === codeEl).toBe(false);
      expect(charEl.contains(codeEl) || codeEl.contains(charEl)).toBe(false);
      expect(charEl.compareDocumentPosition(codeEl) & Node.DOCUMENT_POSITION_FOLLOWING, name).toBeTruthy();
      expect(charEl.textContent).not.toContain("U+");
    }
  });

  it("the accessible name keeps the form char, U+XXXX, status", () => {
    show();
    expect(cell("2 U+0032 missing")).toBeTruthy();
    expect(cell("B U+0042 built")).toBeTruthy();
    expect(cell("C U+0043 error")).toBeTruthy();
  });
  it("a missing cell is disabled; built and error cells are not", () => {
    show();
    expect((cell("A U+0041 missing") as HTMLButtonElement).disabled).toBe(true);
    expect((cell("B U+0042 built") as HTMLButtonElement).disabled).toBe(false);
    expect((cell("C U+0043 error") as HTMLButtonElement).disabled).toBe(false);
  });

  it("one click on a built cell opens its glyph once", () => {
    const open = show();
    fireEvent.click(cell("B U+0042 built"));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("arcs", "B");
  });

  it("one click on an error cell opens its glyph once", () => {
    const open = show();
    fireEvent.click(cell("C U+0043 error"));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("arcs", "C");
  });

  it("a click on a missing cell does nothing", () => {
    const open = show();
    fireEvent.click(cell("A U+0041 missing"));
    expect(open).not.toHaveBeenCalled();
  });

  it("has no detail line and no Open glyph button, even after clicking", () => {
    show();
    fireEvent.click(cell("B U+0042 built"));
    expect(screen.queryByTestId("unicode-detail")).toBeNull();
    expect(screen.queryByRole("button", { name: "Open glyph" })).toBeNull();
  });
});

describe("UnicodeView cell variants and glyph argument", () => {
  // toolcrib's Button has no variant attribute; its variant shows in the inline style (FormComponents.tsx getVariantStyles):
  // primary = filled with --ai-color-primary and no border, danger = filled with --ai-subtheme-error, ghost = transparent with no border,
  // outline = transparent with a 0.0625rem solid border.
  const style = (name: string) => cell(name).getAttribute("style") ?? "";

  it("built is solid primary, error is solid danger, missing is ghost: three different looks", () => {
    show();
    const built = style("B U+0042 built"), error = style("C U+0043 error"), missing = style("A U+0041 missing");
    expect(built).toMatch(/ai-color-primary/);
    expect(built).not.toMatch(/transparent/);
    expect(error).toMatch(/ai-subtheme-error/);
    expect(error).not.toMatch(/transparent/);
    expect(missing).toMatch(/transparent/);
    expect(missing).not.toMatch(/solid/); // ghost has no border; outline would
    expect(built).not.toBe(error);
    expect(built).not.toBe(missing);
    expect(error).not.toBe(missing);
  });

  it("opens the GLYPH name, not the character: comma is glyph 'comma'", () => {
    const open = show();
    fireEvent.click(cell(", U+002C built"));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith("arcs", "comma");
  });
});

describe("UnicodeView font switch", () => {
  it("switching Font changes the heading and the cells, and opens glyphs of that font", () => {
    const open = show();
    expect(screen.getByRole("heading", { name: "Unicode (arcs)" })).toBeTruthy();
    const group = ["group", "radiogroup", "toolbar"].map((r) => screen.queryAllByRole(r, { name: /^font$/i })[0]).find(Boolean)!;
    const item = ["radio", "button"].map((r) => within(group).queryAllByRole(r, { name: "straight" })[0]).find(Boolean)!;
    fireEvent.click(item);
    expect(screen.getByRole("heading", { name: "Unicode (straight)" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "B U+0042 built" })).toBeNull();
    fireEvent.click(cell("D U+0044 built"));
    expect(open).toHaveBeenCalledWith("straight", "D");
  });

  it("the heading has an icon", () => {
    show();
    expect(screen.getByRole("heading", { name: "Unicode (arcs)" }).querySelector("svg.lucide")).not.toBeNull();
  });
});
