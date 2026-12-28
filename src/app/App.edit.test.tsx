import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { App } from "./App.tsx";
import { foundryFiles } from "./foundry.ts";

/*
 * Contract: issue #122 "Contract for PR 2", App wiring. Edit on the open glyph opens the editor in place of the glyph view;
 * the breadcrumb gains "Edit" after "Glyph <name>"; "Glyph <name>" returns; save writes through launcher.writeSource;
 * another glyph, another view or Open folder leaves the editor. Glyph C of arcs: foundry/glyphs/C_.yaml, stroke `body`,
 * knot 0 is `head` ({ dir: 118, no own tension }).
 */

afterEach(cleanup);

beforeAll(() => {
  if (!("PointerEvent" in window)) {
    class PE extends MouseEvent { pointerId: number; constructor(t: string, i: PointerEventInit = {}) { super(t, i); this.pointerId = i.pointerId ?? 1; } }
    (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
  }
});

const ORIGINAL = readFileSync("foundry/glyphs/C_.yaml", "utf8");
const SCALE = 2;

function navTo(name: RegExp) {
  for (const role of ["link", "button", "menuitem", "tab"]) {
    const hit = screen.queryAllByRole(role, { name })[0];
    if (hit) { fireEvent.click(hit); return; }
  }
  throw new Error(`no sidebar item named ${name}`);
}
const trail = () => screen.getAllByLabelText(/^breadcrumbs?$/i)[0]!;
const crumbs = () => Array.from(trail().querySelectorAll("li")).map((li) => (li.textContent ?? "").trim());
const alerts = () => screen.queryAllByRole("alert").filter((a) => (a.textContent ?? "").trim() !== "" && !a.hasAttribute("data-ai-testid"));
const num = (el: Element, a: string) => Number(el.getAttribute(a));

type Writer = (p: string, t: string) => Promise<void>;
const launcher = (writeSource: Writer, extra: Record<string, unknown> = {}) => ({
  start: async () => ({ path: "C:/ws", files: foundryFiles() }),
  openFolder: async () => null,
  writeSource,
  ...extra,
});

function openGlyph() {
  navTo(/Unicode/);
  fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
  return screen.getByRole("heading", { name: "Glyph C (arcs)" });
}
function openEditor() {
  openGlyph();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  return screen.getByTestId("edit-canvas");
}
function stubSvg() {
  const svg = screen.getByRole("img", { name: /^C / });
  const [vx, vy, vw, vh] = svg.getAttribute("viewBox")!.split(/\s+/).map(Number) as [number, number, number, number];
  svg.getBoundingClientRect = () => ({ left: 10, top: 20, width: vw * SCALE, height: vh * SCALE, right: 10 + vw * SCALE, bottom: 20 + vh * SCALE, x: 10, y: 20, toJSON() {} }) as DOMRect;
  return { svg, client: (fx: number, fy: number) => ({ clientX: 10 + (fx - vx) * SCALE, clientY: 20 + (-fy - vy) * SCALE }) };
}
const knot = (n: number) => screen.getByTestId(`edit-knot-body-${n}`);
const status = () => screen.getByTestId("edit-status").textContent;

/** Select the head knot, then drag its out handle straight "up" (font +y) to twice its distance from the knot: dir 90. Returns the knot, the drop length L and the tension before. */
function dragHeadOut(): { before: number; k: { x: number; y: number }; L: number } {
  const { svg, client } = stubSvg();
  const k = { x: num(knot(0), "cx"), y: num(knot(0), "cy") };
  const p = client(k.x, k.y);
  fireEvent.pointerDown(knot(0), { pointerId: 1, ...p });
  fireEvent.pointerUp(svg, { pointerId: 1, ...p });
  const before = panelTension();
  const h = screen.getByTestId("edit-handle-out");
  const hp = { x: num(h, "cx"), y: num(h, "cy") };
  const d = Math.hypot(hp.x - k.x, hp.y - k.y);
  const to = { x: k.x, y: k.y + 2 * d };
  fireEvent.pointerDown(h, { pointerId: 1, ...client(hp.x, hp.y) });
  fireEvent.pointerMove(svg, { pointerId: 1, ...client(to.x, to.y) });
  fireEvent.pointerUp(svg, { pointerId: 1, ...client(to.x, to.y) });
  return { before, k, L: 2 * d };
}
const panelTension = () => Number(/tension (\d+\.\d+)/.exec(screen.getByTestId("edit-panel-knot").textContent!)![1]);

describe("Edit screen in the app", () => {
  it("the glyph page has an Edit button; clicking it replaces the glyph view with the editor", () => {
    render(<App />);
    openGlyph();
    expect(screen.queryByTestId("edit-canvas")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByTestId("edit-canvas")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Glyph C (arcs)" })).toBeNull();
  });

  it("the editor draws glyph C: a dot for each of the five knots of body, nothing active", () => {
    render(<App />);
    openEditor();
    for (const n of [0, 1, 2, 3, 4]) expect(knot(n).getAttribute("data-active")).toBe("false");
    expect(screen.queryByTestId("edit-knot-body-5")).toBeNull();
  });

  it("the breadcrumb is Unicode, arcs, Glyph C, Edit; Glyph C is now a link and Edit is current", () => {
    render(<App />);
    openEditor();
    const c = crumbs();
    expect(c).toHaveLength(4);
    expect(c[0]).toContain("Unicode");
    expect(c[1]).toContain("arcs");
    expect(c[2]).toContain("Glyph C");
    expect(c[3]).toContain("Edit");
    expect(within(trail()).getByRole("link", { name: "Glyph C" })).toBeTruthy();
    expect(trail().querySelector("[aria-current=\"page\"]")!.textContent).toContain("Edit");
  });

  it("the Glyph C crumb returns to the glyph view", () => {
    render(<App />);
    openEditor();
    fireEvent.click(within(trail()).getByRole("link", { name: "Glyph C" }));
    expect(screen.getByRole("heading", { name: "Glyph C (arcs)" })).toBeTruthy();
    expect(screen.queryByTestId("edit-canvas")).toBeNull();
    expect(crumbs()).toHaveLength(3);
  });

  it("Back to glyph (clean) returns to the glyph view", () => {
    render(<App />);
    openEditor();
    fireEvent.click(screen.getByRole("button", { name: "Back to glyph" }));
    expect(screen.getByRole("heading", { name: "Glyph C (arcs)" })).toBeTruthy();
    expect(screen.queryByTestId("edit-canvas")).toBeNull();
  });

  it("a sidebar view leaves the editor", () => {
    render(<App />);
    openEditor();
    navTo(/Diagnostics/);
    expect(screen.queryByTestId("edit-canvas")).toBeNull();
    expect(screen.getByRole("heading", { name: /^Diagnostics/ })).toBeTruthy();
  });

  it("the Unicode crumb leaves the editor for the Unicode list", () => {
    render(<App />);
    openEditor();
    fireEvent.click(within(trail()).getByRole("link", { name: "Unicode" }));
    expect(screen.queryByTestId("edit-canvas")).toBeNull();
    expect(screen.getByRole("heading", { name: "Unicode (arcs)" })).toBeTruthy();
  });

  it("Open folder leaves the editor", async () => {
    const small = { path: "D:/ws/small", files: foundryFiles().filter((f) => f.path !== "fonts/round.yaml" && f.path !== "fonts/straight.yaml") };
    render(<App launcher={launcher(vi.fn<Writer>().mockResolvedValue(), { openFolder: async () => small })} />);
    await screen.findByTestId("count-Part");
    openEditor();
    fireEvent.click(screen.getByRole("button", { name: "Open folder" }));
    await waitFor(() => expect(screen.queryByTestId("edit-canvas")).toBeNull());
  });

  it("dragging the head's out handle then Save writes glyphs/C_.yaml once: head dir 90, tension puts the handle at the drop (KE14), nothing else changed", async () => {
    const writeSource = vi.fn<Writer>().mockResolvedValue();
    render(<App launcher={launcher(writeSource)} />);
    await screen.findByTestId("count-Part");
    openEditor();
    const { before, k, L } = dragHeadOut();
    // The editor re-inspected the new text with the real compiler: the out handle is now drawn where the written tension puts it.
    const hNew = screen.getByTestId("edit-handle-out");
    const dist = Math.hypot(num(hNew, "cx") - k.x, num(hNew, "cy") - k.y);
    expect(status()).toBe("Unsaved changes");
    expect(writeSource).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writeSource).toHaveBeenCalledTimes(1));
    const [path, out] = writeSource.mock.calls[0]!;
    expect(path).toBe("glyphs/C_.yaml");
    const was = parse(ORIGINAL) as { spec: { use: { id: string; with: { knots: Record<string, unknown>[] } }[] } };
    const now = parse(out) as typeof was;
    const wk = was.spec.use[0]!.with.knots, nk = now.spec.use[0]!.with.knots;
    expect(nk[0]!.dir).toBe(90);
    // KE14 chose real geometry over the old ratio (not asserted: 2 * before). Its meaning: the written tension makes the real handle end at the drop
    // (distance L along dir 90). Snapping the tension to 0.05 moves the end by at most 0.025 * t = 0.025 * L / tension, so allow 3 % of L / tension.
    // If the drop is past the segment length d the handle is capped at d (shorter than L); then the handle grew but stays no longer than L.
    const T = nk[0]!.tension as number;
    expect(before).toBeGreaterThan(0);
    expect(num(hNew, "cx")).toBeCloseTo(k.x, 1);
    expect(dist).toBeGreaterThan(0);
    if (dist < L - 0.03 * L / T) expect(dist).toBeLessThan(L); // capped: strictly shorter than the drop
    else expect(Math.abs(dist - L)).toBeLessThanOrEqual(0.03 * L / T);
    expect(nk.slice(1)).toEqual(wk.slice(1));
    expect({ ...nk[0], dir: 0, tension: 0 }).toEqual({ ...wk[0], dir: 0, tension: 0 });
    expect(out.split("\n").length).toBe(ORIGINAL.split("\n").length);
    await waitFor(() => expect(status()).toBe("Saved"));
  });

  it("after a Save the workspace holds the new text: leaving and opening Edit again shows the head at dir 90.00", async () => {
    const writeSource = vi.fn<Writer>().mockResolvedValue();
    render(<App launcher={launcher(writeSource)} />);
    await screen.findByTestId("count-Part");
    openEditor();
    dragHeadOut();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(status()).toBe("Saved"));
    fireEvent.click(screen.getByRole("button", { name: "Back to glyph" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const { svg, client } = stubSvg();
    const k = { x: num(knot(0), "cx"), y: num(knot(0), "cy") };
    fireEvent.pointerDown(knot(0), { pointerId: 1, ...client(k.x, k.y) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(k.x, k.y) });
    expect(screen.getByTestId("edit-panel-knot").textContent).toContain("dir 90.00");
  });

  it("a writeSource that rejects shows an alert naming the path and the editor stays dirty", async () => {
    const writeSource = vi.fn<Writer>().mockRejectedValue(new Error("disk full"));
    render(<App launcher={launcher(writeSource)} />);
    await screen.findByTestId("count-Part");
    openEditor();
    dragHeadOut();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(alerts().length).toBeGreaterThan(0));
    expect(alerts().map((a) => a.textContent).join(" ")).toContain("glyphs/C_.yaml");
    expect(status()).toBe("Unsaved changes");
    expect(writeSource).toHaveBeenCalledTimes(1);
  });

  it("Back to glyph when dirty keeps the editor until Discard changes, and nothing was written", async () => {
    const writeSource = vi.fn<Writer>().mockResolvedValue();
    render(<App launcher={launcher(writeSource)} />);
    await screen.findByTestId("count-Part");
    openEditor();
    dragHeadOut();
    fireEvent.click(screen.getByRole("button", { name: "Back to glyph" }));
    expect(screen.getByTestId("edit-canvas")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByRole("heading", { name: "Glyph C (arcs)" })).toBeTruthy();
    expect(writeSource).not.toHaveBeenCalled();
  });

  it("a discarded edit does not leak: opening Edit again shows the head at its original dir 118.00", async () => {
    render(<App launcher={launcher(vi.fn<Writer>().mockResolvedValue())} />);
    await screen.findByTestId("count-Part");
    openEditor();
    dragHeadOut();
    fireEvent.click(screen.getByRole("button", { name: "Back to glyph" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const { svg, client } = stubSvg();
    const k = { x: num(knot(0), "cx"), y: num(knot(0), "cy") };
    fireEvent.pointerDown(knot(0), { pointerId: 1, ...client(k.x, k.y) });
    fireEvent.pointerUp(svg, { pointerId: 1, ...client(k.x, k.y) });
    expect(screen.getByTestId("edit-panel-knot").textContent).toContain("dir 118.00");
  });
});

describe("Leaving the editor resets it: opening a glyph again shows the plain glyph view", () => {
  const plain = (name = "Glyph C (arcs)") => {
    expect(screen.getByRole("heading", { name })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByTestId("edit-canvas")).toBeNull();
  };

  it("sidebar: Edit, go to Unicode from the sidebar, open C again", () => {
    render(<App />);
    openEditor();
    navTo(/Unicode/);
    expect(screen.queryByTestId("edit-canvas")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    plain();
  });

  it("sidebar: Edit, go to Diagnostics, then Unicode, open C again", () => {
    render(<App />);
    openEditor();
    navTo(/Diagnostics/);
    navTo(/Unicode/);
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    plain();
  });

  it("Unicode crumb: Edit, click the Unicode crumb, open C again", () => {
    render(<App />);
    openEditor();
    fireEvent.click(within(trail()).getByRole("link", { name: "Unicode" }));
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    plain();
  });

  it("Open folder: Edit, open a folder, then Unicode and open C again", async () => {
    const again = { path: "D:/ws/again", files: foundryFiles() };
    render(<App launcher={launcher(vi.fn<Writer>().mockResolvedValue(), { openFolder: async () => again })} />);
    await screen.findByTestId("count-Part");
    openEditor();
    fireEvent.click(screen.getByRole("button", { name: "Open folder" }));
    await waitFor(() => expect(screen.queryByTestId("edit-canvas")).toBeNull());
    navTo(/Unicode/);
    fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
    plain();
  });

  it("font crumb: Edit on C, leave by the font crumb, open a different glyph (e): glyph view, not the editor", () => {
    render(<App />);
    openEditor();
    fireEvent.click(within(trail()).getByRole("link", { name: "arcs" }));
    fireEvent.click(screen.getByRole("button", { name: "e U+0065 built" }));
    expect(screen.getByRole("heading", { name: "Glyph e (arcs)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.queryByTestId("edit-canvas")).toBeNull();
  });
});
