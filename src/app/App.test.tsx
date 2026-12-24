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

/** The breadcrumb trail. Assumption: toolcrib's Breadcrumb is labelled "Breadcrumbs" (react-aria default) or "Breadcrumb". */
const trail = () => screen.getAllByLabelText(/^breadcrumbs?$/i)[0]!;
const crumbs = () => Array.from(trail().querySelectorAll("li")).map((li) => (li.textContent ?? "").trim());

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

  // Issue #94 refactor: the detail line is gone; a built cell opens its glyph page at once, a missing cell is disabled.
  it("clicking a built codepoint opens its glyph page in one click; there is no detail line", () => {
    openUnicode();
    fireEvent.click(cp("C U+0043 built"));
    expect(screen.getByRole("heading", { name: "Glyph C (arcs)" })).toBeTruthy();
    expect(screen.queryByTestId("unicode-detail")).toBeNull();
  });

  it("a missing codepoint is disabled and clicking it does not leave the list", () => {
    openUnicode();
    expect((cp("A U+0041 missing") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(cp("A U+0041 missing"));
    expect(screen.getByRole("heading", { name: "Unicode (arcs)" })).toBeTruthy();
  });

  it("picking another Font changes the heading", () => {
    openUnicode();
    chooseFont("straight");
    expect(screen.getByRole("heading", { name: "Unicode (straight)" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Unicode (arcs)" })).toBeNull();
  });
});

// Launcher (issue #92). Expected values come from the slice 92 contract and hand reasoning. The full bundled foundry has
// Font: 4 (arcs, first-slice, round, straight; see the Overview cases above). The "small" set is the same foundry minus
// fonts/round.yaml and fonts/straight.yaml: nothing references a Font document, so only the Font count changes, to 2.
import { waitFor } from "@testing-library/react";
import { foundryFiles } from "./foundry.ts";
import type { LaunchResult } from "./workspace/launch.ts";

describe("Launcher", () => {
  const full = (): LaunchResult => ({ path: "C:/ws/full", files: foundryFiles() });
  const small = (): LaunchResult => ({
    path: "D:/ws/small",
    files: foundryFiles().filter((f) => f.path !== "fonts/round.yaml" && f.path !== "fonts/straight.yaml"),
  });
  const font = () => screen.getByTestId("count-Font").textContent;
  const path = () => screen.getByTestId("workspace-path").textContent;
  const openFolderButton = () => screen.getByRole("button", { name: "Open folder" });
  const ready = () => screen.findByTestId("count-Part");
  // The toolcrib shell already renders empty live regions, so look only at ones that carry text.
  const withText = (role: string) => screen.queryAllByRole(role).filter((e) => (e.textContent ?? "").trim() !== "");
  const alertText = () => withText("alert").map((e) => e.textContent).join(" | ");

  it("shows a loading status first, then the Overview counts of the started workspace", async () => {
    let resolve!: (r: LaunchResult) => void;
    const launcher = { start: () => new Promise<LaunchResult>((r) => { resolve = r; }), openFolder: async () => null };
    render(<App launcher={launcher} />);
    expect(withText("status").map((e) => e.textContent).join(" | ")).toMatch(/loading workspace/i);
    expect(screen.queryByTestId("count-Part")).toBeNull();
    resolve(full());
    await ready();
    expect(screen.getByTestId("count-Part").textContent).toBe("Part: 24");
    expect(font()).toBe("Font: 4");
    expect(screen.queryByText(/loading workspace/i)).toBeNull();
  });

  it("shows the workspace path in the header", async () => {
    render(<App launcher={{ start: async () => full(), openFolder: async () => null }} />);
    await ready();
    expect(path()).toContain("C:/ws/full");
  });

  it("shows a notice in an alert", async () => {
    render(<App launcher={{ start: async () => ({ ...full(), notice: 'Workspace "X" was not found; opened the default workspace.' }), openFolder: async () => null }} />);
    await ready();
    expect(alertText()).toContain('Workspace "X" was not found; opened the default workspace.');
  });

  it("Open folder replaces the workspace: counts and path change, the notice is cleared", async () => {
    const launcher = { start: async () => ({ ...full(), notice: "careful now" }), openFolder: async () => small() };
    render(<App launcher={launcher} />);
    await ready();
    expect(font()).toBe("Font: 4");
    expect(alertText()).toContain("careful now");
    fireEvent.click(openFolderButton());
    await waitFor(() => expect(font()).toBe("Font: 2"));
    expect(path()).toContain("D:/ws/small");
    expect(path()).not.toContain("C:/ws/full");
    expect(screen.queryByText(/careful now/)).toBeNull();
    expect(alertText()).toBe("");
  });

  it("a null result from Open folder changes nothing", async () => {
    let calls = 0;
    const launcher = { start: async () => ({ ...full(), notice: "keep me" }), openFolder: async () => { calls++; return null; } };
    render(<App launcher={launcher} />);
    await ready();
    fireEvent.click(openFolderButton());
    await waitFor(() => expect(calls).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(font()).toBe("Font: 4");
    expect(path()).toContain("C:/ws/full");
    expect(alertText()).toContain("keep me");
  });

  it("a rejected start() shows its message in an alert and no workspace", async () => {
    render(<App launcher={{ start: async () => { throw new Error("disk exploded"); }, openFolder: async () => null }} />);
    await waitFor(() => expect(alertText()).toContain("disk exploded"));
    expect(screen.queryByTestId("count-Part")).toBeNull();
  });

  it("a rejected openFolder() shows its message in an alert and keeps the previous workspace", async () => {
    const launcher = { start: async () => full(), openFolder: async (): Promise<LaunchResult | null> => { throw new Error("not a workspace"); } };
    render(<App launcher={launcher} />);
    await ready();
    fireEvent.click(openFolderButton());
    await waitFor(() => expect(alertText()).toContain("not a workspace"));
    expect(font()).toBe("Font: 4");
    expect(path()).toContain("C:/ws/full");
  });

  it("without a launcher there is no Open folder button and the bundled foundry shows at once", () => {
    render(<App />);
    expect(screen.queryByRole("button", { name: "Open folder" })).toBeNull();
    expect(screen.getByTestId("count-Part").textContent).toBe("Part: 24");
    expect(alertText()).toBe("");
  });
});

// Jobs panel (issue #93 slice B). Expected values come from the slice B contract: the Jobs sidebar item exists only with a `jobs` client,
// sits between Unicode and Diagnostics, and its view has the three Run buttons.
import type { JobClient } from "./jobs/client.ts";

describe("Jobs in the app", () => {
  const stub = (): JobClient => ({ jobs: () => [], notices: () => [], subscribe: () => () => {}, run: async () => "x", cancel: () => {}, dispose: () => {} });
  const navItem = (name: RegExp): HTMLElement => {
    for (const role of ["link", "button", "menuitem", "tab"]) {
      const hit = screen.queryAllByRole(role, { name })[0];
      if (hit) return hit;
    }
    throw new Error(`no sidebar item named ${name}`);
  };
  const hasNav = (name: RegExp) => ["link", "button", "menuitem", "tab"].some((r) => screen.queryAllByRole(r, { name }).length > 0);

  it("has no Jobs item without a jobs client", () => {
    render(<App />);
    expect(hasNav(/^Jobs$/)).toBe(false);
  });

  it("has a Jobs item between Unicode and Diagnostics when a jobs client is given", () => {
    render(<App jobs={stub()} />);
    const u = navItem(/Unicode/), j = navItem(/^Jobs$/), d = navItem(/Diagnostics/);
    expect(u.compareDocumentPosition(j) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(j.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("selecting Jobs shows the Run buttons and hides the Overview", () => {
    render(<App jobs={stub()} />);
    fireEvent.click(navItem(/^Jobs$/));
    for (const k of ["check", "export", "compile"]) expect(screen.getByRole("button", { name: `Run ${k}` })).toBeTruthy();
    expect(screen.queryByTestId("count-Part")).toBeNull();
  });
});

// Job outputs (issue #93 slice C): App passes `readOutput` through to the Jobs view.
describe("Job outputs in the app", () => {
  it("a readOutput prop reaches the Jobs view, so clicking an svg output shows the preview", async () => {
    const done = { id: "j1", kind: "export", status: "succeeded" as const, phase: "", progress: 1, log: [], diagnostics: [], outputs: ["build/p.svg"] };
    const jobs: JobClient = { jobs: () => [done], notices: () => [], subscribe: () => () => {}, run: async () => "x", cancel: () => {}, dispose: () => {} };
    render(<App jobs={jobs} readOutput={async () => "<svg/>"} />);
    for (const role of ["link", "button", "menuitem", "tab"]) {
      const hit = screen.queryAllByRole(role, { name: /^Jobs$/ })[0];
      if (hit) { fireEvent.click(hit); break; }
    }
    fireEvent.click(screen.getByRole("button", { name: "build/p.svg" }));
    const pv = await screen.findByTestId("output-preview");
    expect(pv.querySelector("img")!.getAttribute("alt")).toBe("build/p.svg");
  });
});

// Open glyph (issue #96 slice A, reworked by #94): one click on a built cell opens the glyph view; the breadcrumb returns.
describe("Open glyph", () => {
  const openUnicode = () => { render(<App />); navTo(/Unicode/); };

  it("one click on a built codepoint opens the glyph view, and the Unicode crumb returns to the list", () => {
    openUnicode();
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    expect(screen.getByRole("heading", { name: "Glyph C (arcs)" })).toBeTruthy();
    fireEvent.click(within(trail()).getByRole("link", { name: "Unicode" }));
    expect(screen.getByRole("heading", { name: "Unicode (arcs)" })).toBeTruthy();
  });

  it("has no Open glyph and no Back button anywhere", () => {
    openUnicode();
    expect(screen.queryByRole("button", { name: "Open glyph" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    expect(screen.queryByRole("button", { name: "Open glyph" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });
});

// Knot editing in the app (issue #96 slice B). Expected values come from the unedited glyph's own drawing (read from the
// first render) and the bundled foundry/glyphs/C_.yaml: head is `[0.9 * width, 0.77 * cap_height]`, so dropping it at
// 8/9 of its x and 0.7/0.77 of its y means ratios exactly 0.8 and 0.7 whatever width and cap_height are.
import { readFileSync } from "node:fs";
import { vi, beforeAll } from "vitest";

describe("Knot editing in the app", () => {
  beforeAll(() => {
    if (!("PointerEvent" in window)) {
      class PE extends MouseEvent { pointerId: number; constructor(t: string, i: PointerEventInit = {}) { super(t, i); this.pointerId = i.pointerId ?? 1; } }
      (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
    }
  });
  const ORIGINAL = readFileSync("foundry/glyphs/C_.yaml", "utf8");
  const SCALE = 2;
  const text = (role: string) => screen.queryAllByRole(role).filter((e) => (e.textContent ?? "").trim() !== "" && !e.hasAttribute("data-ai-testid"));

  /** Open glyph C of arcs through Unicode: select the built codepoint, press Open glyph when that step still exists. */
  function openC() {
    navTo(/Unicode/);
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    const open = screen.queryByRole("button", { name: "Open glyph" });
    if (open) fireEvent.click(open);
    return screen.getByRole("heading", { name: "Glyph C (arcs)" });
  }
  const dot = (n: number) => screen.getByTestId(`knot-body-${n}`);
  const pos = (n: number) => ({ x: Number(dot(n).getAttribute("cx")), y: Number(dot(n).getAttribute("cy")) });

  function stubSvg() {
    const svg = screen.getByRole("img", { name: /^C / });
    const [vx, vy, vw, vh] = svg.getAttribute("viewBox")!.split(/\s+/).map(Number) as [number, number, number, number];
    svg.getBoundingClientRect = () => ({ left: 10, top: 20, width: vw * SCALE, height: vh * SCALE, right: 10 + vw * SCALE, bottom: 20 + vh * SCALE, x: 10, y: 20, toJSON() {} }) as DOMRect;
    return { svg, client: (fx: number, fy: number) => ({ clientX: 10 + (fx - vx) * SCALE, clientY: 20 + (-fy - vy) * SCALE }) };
  }
  function dragHead() {
    const { svg, client } = stubSvg();
    const from = pos(0), to = { x: (from.x * 8) / 9, y: (from.y * 0.7) / 0.77 };
    fireEvent.pointerDown(dot(0), { pointerId: 1, ...client(from.x, from.y) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(to.x, to.y) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(to.x, to.y) });
    return { from, to };
  }
  const launcher = (writeSource: (p: string, t: string) => Promise<void>) => ({ start: async () => ({ path: "C:/ws", files: foundryFiles() }), openFolder: async () => null, writeSource });
  async function openCWith(l: ReturnType<typeof launcher>) {
    render(<App launcher={l} />);
    await screen.findByTestId("count-Part");
    openC();
  }

  it("locks the knots whose YAML is not <ratio> * <name> and shows why; the head knot is free", () => {
    render(<App />);
    openC();
    for (const n of [1, 2, 3, 4]) expect(dot(n).getAttribute("data-locked"), `knot ${n}`).toBe("true");
    expect(dot(0).getAttribute("data-locked")).not.toBe("true");
    const shows = (...parts: string[]) => Array.from(document.body.querySelectorAll("*")).some((e) => { const t = e.textContent ?? ""; return t.length < 500 && parts.every((p) => t.includes(p)); });
    // Contract point 5: the reason no longer carries glyph/instance or the word locked; it says "Not draggable".
    expect(shows("side", "stem / 2", "Not draggable")).toBe(true);
    expect(shows("base", "hairline / 2 - overshoot", "Not draggable")).toBe(true);
    expect(shows("crown", "cap_height + overshoot - hairline / 2", "Not draggable")).toBe(true);
    expect(shows("lower", "Not draggable")).toBe(true);
  });

  it("dragging the head knot moves the drawn knot to the dropped place and shows no error", async () => {
    render(<App />);
    openC();
    const { to } = dragHead();
    await waitFor(() => expect(Math.abs(pos(0).x - to.x)).toBeLessThan(0.5));
    expect(pos(0).y).toBeCloseTo(to.y, 0);
    expect(text("alert")).toHaveLength(0);
  });

  it("writes glyphs/C_.yaml once, changing only the head ratios and never a raw number", async () => {
    const writeSource = vi.fn<(p: string, t: string) => Promise<void>>().mockResolvedValue();
    await openCWith(launcher(writeSource));
    const { from, to } = dragHead();
    await waitFor(() => expect(writeSource).toHaveBeenCalledTimes(1));
    const [path, out] = writeSource.mock.calls[0]!;
    expect(path).toBe("glyphs/C_.yaml");
    expect(out).toBe(ORIGINAL.replace("at: [0.9 * width, 0.77 * cap_height]", "at: [0.8 * width, 0.7 * cap_height]"));
    for (const raw of [from.x, from.y, to.x, to.y]) expect(out).not.toContain(String(raw));
  });

  it("a writeSource that rejects shows an alert naming the path and leaves the drawing unchanged", async () => {
    const writeSource = vi.fn<(p: string, t: string) => Promise<void>>().mockRejectedValue(new Error("disk full"));
    await openCWith(launcher(writeSource));
    const before = pos(0);
    dragHead();
    await waitFor(() => expect(text("alert").length).toBeGreaterThan(0));
    expect(text("alert").map((a) => a.textContent).join(" ")).toContain("glyphs/C_.yaml");
    expect(pos(0)).toEqual(before);
    expect(writeSource).toHaveBeenCalledTimes(1);
  });

  /** Pointer drag of knot head from its drawn place to (x, y) in font units. */
  function dragHeadTo(x: number, y: number) {
    const { svg, client } = stubSvg();
    const from = pos(0);
    fireEvent.pointerDown(dot(0), { pointerId: 1, ...client(from.x, from.y) });
    fireEvent.pointerMove(svg, { pointerId: 1, ...client(x, y) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(x, y) });
  }
  function chooseMaster(name: string) {
    const group = ["group", "radiogroup", "toolbar"].map((r) => screen.queryAllByRole(r, { name: /^master$/i })[0]).find(Boolean)!;
    const item = ["radio", "button"].map((r) => within(group).queryAllByRole(r, { name })[0]).find(Boolean)!;
    fireEvent.click(item);
  }

  it("the ratio comes from the master shown: in bold it is drop / width of bold", async () => {
    const writeSource = vi.fn<(p: string, t: string) => Promise<void>>().mockResolvedValue();
    await openCWith(launcher(writeSource));
    const regularCx = pos(0).x; // 0.9 * width_regular
    chooseMaster("bold");
    const from = pos(0); // 0.9 * width_bold
    expect(Math.abs(from.x - regularCx), "bold must be wider or narrower than regular").toBeGreaterThan(regularCx * 0.02);
    const drop = (from.x * 8) / 9; // 0.8 * width_bold exactly; against regular it would be 0.8 * width_bold / width_regular
    const wrong = Math.round(((drop / (regularCx / 0.9)) * 1000)) / 1000;
    expect(Math.abs(wrong - 0.8)).toBeGreaterThan(0.002);
    dragHeadTo(drop, from.y);
    await waitFor(() => expect(writeSource).toHaveBeenCalledTimes(1));
    const out = writeSource.mock.calls[0]![1];
    expect(out).toBe(ORIGINAL.replace("at: [0.9 * width,", "at: [0.8 * width,"));
    expect(out).not.toContain(`[${wrong} * width`);
    await waitFor(() => expect(Math.abs(pos(0).x - drop)).toBeLessThan(0.5)); // the bold drawing lands on the drop
  });

  it("refuses an edit that adds an error diagnostic: error Alert with the core message, nothing written, drawing unchanged", async () => {
    // Geometry never errors in the core; an absurd drop does: ratio 1e24 / width prints as 1e+22 or more, which is not
    // a valid expression number (probe: the core says: cannot read this expression ... but "1" found).
    const writeSource = vi.fn<(p: string, t: string) => Promise<void>>().mockResolvedValue();
    await openCWith(launcher(writeSource));
    const before = pos(0);
    dragHeadTo(1e27, before.y);
    await waitFor(() => expect(text("alert").length).toBeGreaterThan(0));
    expect(text("alert").map((a) => a.textContent).join(" ")).toContain("cannot read this expression");
    expect(writeSource).not.toHaveBeenCalled();
    expect(pos(0)).toEqual(before);
  });
});

// App chrome (issue #94 refactor). Expected values are the contract text: lucide icons, one scroll container per page,
// a Breadcrumb trail instead of Back. Assumptions: crumbs are <li>s of one labelled list (trail above); a clickable crumb has
// role link, the current one has aria-current="page" and is not a link; icons are <svg class="lucide ...">.
describe("App chrome", () => {
  const item = (name: RegExp) => { for (const role of ["link", "button", "menuitem", "tab"]) { const h = screen.queryAllByRole(role, { name })[0]; if (h) return h; } throw new Error(`no item ${name}`); };
  const stubJobs = (): JobClient => ({ jobs: () => [{ id: "j1", kind: "check", status: "running" as const, phase: "", progress: 0, log: [], diagnostics: [], outputs: [] }], notices: () => [], subscribe: () => () => {}, run: async () => "x", cancel: () => {}, dispose: () => {} });
  const overflowY = (el: Element) => getComputedStyle(el).overflowY;

  it("every sidebar item contains a lucide icon", () => {
    render(<App jobs={stubJobs()} />);
    for (const n of [/Overview/, /Unicode/, /^Jobs$/, /Diagnostics/]) expect(item(n).querySelector("svg.lucide"), String(n)).not.toBeNull();
  });

  it("each page renders in one scroll container (page-scroll) with overflow-y auto or scroll", () => {
    render(<App jobs={stubJobs()} />);
    for (const n of [/Overview/, /Unicode/, /^Jobs$/, /Diagnostics/]) {
      fireEvent.click(item(n));
      const page = screen.getByTestId("page-scroll");
      expect(["auto", "scroll"], String(n)).toContain(overflowY(page));
    }
    fireEvent.click(item(/Unicode/));
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    expect(["auto", "scroll"]).toContain(overflowY(screen.getByTestId("page-scroll")));
  });

  it("page headings carry an icon", () => {
    render(<App jobs={stubJobs()} />);
    const lead = () => within(screen.getByTestId("page-scroll"));
    // Overview has no heading element: its title text "Overview" sits next to an svg.lucide.
    // "Overview" appears twice (the breadcrumb's current crumb and the page title); the title is the match outside the breadcrumb.
    const title = lead().getAllByText(/^Overview$/).find((el) => !trail().contains(el))!;
    expect(title.parentElement!.querySelector("svg.lucide") ?? title.querySelector("svg.lucide")).not.toBeNull();
    for (const [n, h] of [[/Unicode/, /^Unicode \(arcs\)$/], [/^Jobs$/, /^Jobs$/], [/Diagnostics/, /^Diagnostics/]] as const) {
      fireEvent.click(item(n));
      expect(lead().getByRole("heading", { name: h }).querySelector("svg.lucide"), String(n)).not.toBeNull();
    }
    fireEvent.click(item(/Unicode/));
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    expect(lead().getByRole("heading", { name: "Glyph C (arcs)" }).querySelector("svg.lucide")).not.toBeNull();
  });

  it("top pages show a single current crumb that is not a link", () => {
    render(<App jobs={stubJobs()} />);
    for (const [n, label] of [[/Overview/, "Overview"], [/Unicode/, "Unicode"], [/^Jobs$/, "Jobs"], [/Diagnostics/, "Diagnostics"]] as const) {
      fireEvent.click(item(n));
      expect(crumbs(), label).toHaveLength(1);
      expect(crumbs()[0]).toContain(label);
      expect(trail().querySelector("[aria-current=\"page\"]")).not.toBeNull();
      expect(within(trail()).queryAllByRole("link")).toHaveLength(0);
    }
  });

  it("the glyph page trail is Unicode, font, Glyph name: the first two are links, the last is current", () => {
    render(<App />);
    navTo(/Unicode/);
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    const c = crumbs();
    expect(c).toHaveLength(3);
    expect(c[0]).toContain("Unicode");
    expect(c[1]).toContain("arcs");
    expect(c[2]).toContain("Glyph C");
    expect(within(trail()).getByRole("link", { name: "Unicode" })).toBeTruthy();
    expect(within(trail()).getByRole("link", { name: "arcs" })).toBeTruthy();
    expect(within(trail()).queryByRole("link", { name: /Glyph C/ })).toBeNull();
    expect(trail().querySelector("[aria-current=\"page\"]")!.textContent).toContain("Glyph C");
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("the font crumb returns to the Unicode list with that font selected", () => {
    render(<App />);
    navTo(/Unicode/);
    const group = ["group", "radiogroup", "toolbar"].map((r) => screen.queryAllByRole(r, { name: /^font$/i })[0]).find(Boolean)!;
    fireEvent.click(["radio", "button"].map((r) => within(group).queryAllByRole(r, { name: "straight" })[0]).find(Boolean)!);
    expect(screen.getByRole("heading", { name: "Unicode (straight)" })).toBeTruthy();
    const builtCell = screen.getAllByRole("button", { name: /U\+[0-9A-F]{4} built$/ })[0]!;
    fireEvent.click(builtCell);
    expect(crumbs()[1]).toContain("straight");
    fireEvent.click(within(trail()).getByRole("link", { name: "straight" }));
    expect(screen.getByRole("heading", { name: "Unicode (straight)" })).toBeTruthy();
  });

  it("each page starts at the top: navigating gives a page-scroll that is not scrolled", () => {
    render(<App jobs={stubJobs()} />);
    navTo(/Unicode/);
    const before = screen.getByTestId("page-scroll");
    before.scrollTop = 120;
    expect(before.scrollTop).toBe(120);
    navTo(/Diagnostics/);
    const after = screen.getByTestId("page-scroll");
    expect(after.scrollTop).toBe(0);
    expect(after === before && before.scrollTop !== 0).toBe(false);
  });

  it("a sidebar click still closes an open glyph", () => {
    render(<App />);
    navTo(/Unicode/);
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    navTo(/Diagnostics/);
    expect(screen.queryByRole("heading", { name: "Glyph C (arcs)" })).toBeNull();
    expect(screen.getByRole("heading", { name: /^Diagnostics/ })).toBeTruthy();
  });

  it("Jobs run buttons have a Play icon and Cancel has a Square icon", () => {
    render(<App jobs={stubJobs()} />);
    fireEvent.click(item(/^Jobs$/));
    for (const k of ["check", "export", "compile"]) expect(screen.getByRole("button", { name: `Run ${k}` }).querySelector("svg.lucide-play"), k).not.toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" }).querySelector("svg.lucide-square")).not.toBeNull();
  });

  it("Open folder has a FolderOpen icon", async () => {
    const launcher = { start: async () => ({ path: "C:/ws", files: foundryFiles() }), openFolder: async () => null };
    render(<App launcher={launcher} />);
    await screen.findByTestId("count-Part");
    expect(screen.getByRole("button", { name: "Open folder" }).querySelector("svg.lucide-folder-open")).not.toBeNull();
  });
});
