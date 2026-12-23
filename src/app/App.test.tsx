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
