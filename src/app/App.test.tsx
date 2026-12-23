import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { App } from "./App.tsx";

// Expected answers come from the slice A contract on issue #94: `npm run check` prints
// "OK: 24 Part, 5 Filter, 76 Glyph, 6 Flavor, 4 Font" with 9 warnings and 0 errors; query and filter results are stated there too.
afterEach(cleanup);

/** Click the sidebar item with this accessible name (first match among link, button, menuitem, tab). */
function navTo(name: RegExp) {
  for (const role of ["link", "button", "menuitem", "tab"]) {
    const hit = screen.queryAllByRole(role, { name })[0];
    if (hit) { fireEvent.click(hit); return; }
  }
  throw new Error(`no sidebar item named ${name}`);
}

function openDiagnostics() {
  render(<App />);
  navTo(/Diagnostics/);
}

/** Data rows only: every `row` role minus the header row. */
const dataRows = () => screen.queryAllByRole("row").filter((r) => within(r).queryAllByRole("columnheader").length === 0);

const quickFilter = () => {
  const hit = screen.queryAllByRole("searchbox", { name: /filter/i })[0] ?? screen.queryAllByRole("textbox", { name: /filter/i })[0];
  if (!hit) throw new Error("no quick filter box named /filter/i");
  return hit;
};
const typeQuery = (q: string) => fireEvent.change(quickFilter(), { target: { value: q } });

/** The severity ToggleGroup: found by name /severity/i, then an item named exactly All, Errors or Warnings. */
function chooseSeverity(name: RegExp) {
  const group = ["group", "radiogroup", "toolbar"].map((r) => screen.queryAllByRole(r, { name: /severity/i })[0]).find(Boolean);
  if (!group) throw new Error("no severity group named /severity/i");
  const item = ["radio", "button"].map((r) => within(group).queryAllByRole(r, { name })[0]).find(Boolean);
  if (!item) throw new Error(`no severity item named ${name}`);
  fireEvent.click(item);
}

describe("Overview", () => {
  it("is the default view and shows the same document counts as npm run check", () => {
    render(<App />);
    const want = { Part: 24, Filter: 5, Glyph: 76, Flavor: 6, Font: 4 };
    for (const [kind, n] of Object.entries(want)) expect(screen.getByTestId(`count-${kind}`).textContent).toBe(`${kind}: ${n}`);
  });

  it("is reachable from the sidebar by name, after leaving it", () => {
    openDiagnostics();
    expect(screen.queryByTestId("count-Part")).toBeNull();
    navTo(/Overview/);
    expect(screen.getByTestId("count-Part").textContent).toBe("Part: 24");
  });
});

describe("Diagnostics view", () => {
  it("has a sidebar item that shows the count", () => {
    render(<App />);
    expect(screen.getAllByText(/Diagnostics \(9\)/).length).toBeGreaterThan(0);
  });

  it("shows the heading, and nine rows (all warnings)", () => {
    openDiagnostics();
    expect(screen.getByRole("heading", { name: "Diagnostics (9, 0 error)" })).toBeTruthy();
    expect(dataRows()).toHaveLength(9);
  });

  it("quick filter: serif leaves one row", () => {
    openDiagnostics();
    typeQuery("serif");
    expect(dataRows()).toHaveLength(1);
  });

  it("quick filter: PARTS/ENDS (any case) leaves five rows", () => {
    openDiagnostics();
    typeQuery("PARTS/ENDS");
    expect(dataRows()).toHaveLength(5);
  });

  it("quick filter: a whitespace-only query keeps all nine rows", () => {
    openDiagnostics();
    typeQuery("   ");
    expect(dataRows()).toHaveLength(9);
  });

  it("severity filter: Errors leaves no rows and shows the empty state", () => {
    openDiagnostics();
    chooseSeverity(/^Errors$/);
    expect(dataRows()).toHaveLength(0);
    expect(screen.getByTestId("diagnostics-empty")).toBeTruthy();
  });

  it("severity filter: Warnings keeps nine rows, All restores them after Errors", () => {
    openDiagnostics();
    chooseSeverity(/^Warnings$/);
    expect(dataRows()).toHaveLength(9);
    chooseSeverity(/^Errors$/);
    chooseSeverity(/^All$/);
    expect(dataRows()).toHaveLength(9);
    expect(screen.queryByTestId("diagnostics-empty")).toBeNull();
  });

  it("the heading counts the whole set, not the filtered rows", () => {
    openDiagnostics();
    typeQuery("serif");
    expect(screen.getByRole("heading", { name: "Diagnostics (9, 0 error)" })).toBeTruthy();
  });
});

describe("Overview cards", () => {
  it("groups the document counts and the diagnostics KPIs into two cards", () => {
    render(<App />);
    expect(screen.getByText("Documents")).toBeTruthy();
    const title = screen.getByText("Diagnostics", { selector: "span" });
    const card = title.closest("[data-ai-testid], section, article") ?? title.parentElement!.parentElement!.parentElement!;
    expect(card.contains(screen.getByTestId("kpi-errors"))).toBe(true);
    expect(card.contains(screen.getByTestId("kpi-warnings"))).toBe(true);
    expect(card.contains(screen.getByTestId("count-Part"))).toBe(false);
  });

  it("tints the error and warning KPIs with their own subthemes", () => {
    render(<App />);
    expect(screen.getByTestId("kpi-errors").outerHTML).toMatch(/subtheme-error/);
    expect(screen.getByTestId("kpi-warnings").outerHTML).toMatch(/subtheme-warning/);
    expect(screen.getByTestId("kpi-errors").outerHTML).not.toMatch(/subtheme-warning/);
  });
});

// Unicode view. Expected values come from the slice B contract on issue #94 and from reading foundry/glyphs and foundry/fonts/arcs.yaml by hand:
// arcs lists .notdef (no codepoint), space (U+0020, U+00A0), e v C G S U f t j J ? ( ) { } 2 3 5 6 9 & @ ~.
// That is 5 uppercase (C G J S U), 5 lowercase (e f j t v), 5 digits (2 3 5 6 9), 7 punctuation (& ( ) ? @ { }),
// 1 symbol (~), 2 other (U+0020, U+00A0). The 95 printable ASCII codepoints minus the 24 arcs claims leave 71 missing:
// 21 uppercase, 21 lowercase, 5 digits, 16 punctuation (23 ASCII P* minus 7), 8 symbols (9 ASCII S* minus 1). All glyphs build (0 errors).
describe("Unicode view", () => {
  const openUnicode = () => { render(<App />); navTo(/Unicode/); };

  function chooseFont(name: string) {
    const group = ["group", "radiogroup", "toolbar"].map((r) => screen.queryAllByRole(r, { name: /^font$/i })[0]).find(Boolean);
    if (!group) throw new Error("no Font group named Font");
    const item = ["radio", "button"].map((r) => within(group).queryAllByRole(r, { name })[0]).find(Boolean);
    if (!item) throw new Error(`no Font item named ${name}`);
    fireEvent.click(item);
  }
  const cp = (name: string) => screen.getByRole("button", { name });

  it("has a Unicode sidebar item that opens the view with the default Font heading", () => {
    openUnicode();
    expect(screen.getByRole("heading", { name: "Unicode (arcs)" })).toBeTruthy();
  });

  it("shows a card per non-empty class with the hand-derived titles, and no Marks card", () => {
    openUnicode();
    for (const t of ["Uppercase letters", "Lowercase letters", "Digits", "Punctuation", "Symbols", "Other"]) expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    expect(screen.queryByText("Marks")).toBeNull();
  });

  it("subtitles carry the built and missing counts for arcs", () => {
    openUnicode();
    const text = document.body.textContent ?? "";
    expect(text).toMatch(/5 built, (0 error, )?21 missing/); // upper and lower
    expect(text).toMatch(/5 built, (0 error, )?5 missing/); // digits
    expect(text).toMatch(/7 built, (0 error, )?16 missing/); // punctuation
    expect(text).toMatch(/1 built, (0 error, )?8 missing/); // symbols
    expect(text).toMatch(/2 built/); // other
  });

  it("codepoint buttons are named char, label, status", () => {
    openUnicode();
    expect(cp("C U+0043 built")).toBeTruthy();
    expect(cp("2 U+0032 built")).toBeTruthy();
    expect(cp("~ U+007E built")).toBeTruthy();
    expect(cp("A U+0041 missing")).toBeTruthy();
    expect(cp("z U+007A missing")).toBeTruthy();
  });

  it("clicking a built codepoint fills the detail", () => {
    openUnicode();
    fireEvent.click(cp("C U+0043 built"));
    expect(screen.getByTestId("unicode-detail").textContent).toBe("U+0043 C · glyph C · built");
    fireEvent.click(cp("~ U+007E built"));
    expect(screen.getByTestId("unicode-detail").textContent).toBe("U+007E ~ · glyph asciitilde · built");
  });

  it("clicking a missing codepoint shows glyph none", () => {
    openUnicode();
    fireEvent.click(cp("A U+0041 missing"));
    expect(screen.getByTestId("unicode-detail").textContent).toBe("U+0041 A · glyph none · missing");
  });

  it("picking another Font changes the heading", () => {
    openUnicode();
    chooseFont("straight");
    expect(screen.getByRole("heading", { name: "Unicode (straight)" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Unicode (arcs)" })).toBeNull();
  });
});
