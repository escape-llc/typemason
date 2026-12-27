import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "./App.tsx";
import { foundryFiles } from "./foundry.ts";

/*
 * Issue #122, Contract: back/forward navigation, App wiring. Header buttons "Go back" / "Go forward" (disabled when there is
 * nothing to go to); every navigation records a step except the current page and choosing a Unicode font; Back/Forward restore
 * page, breadcrumb trail and sidebar active item; Alt+ArrowLeft/Right on the document (ignored in editable fields, preventDefault
 * when handled); mouseup button 3 = back, 4 = forward (preventDefault); a dirty editor asks first ("You have unsaved changes.",
 * "Discard changes" goes, "Keep editing" stays and the history is unchanged); Open folder resets the history to one entry.
 * Glyph C of arcs is the sample glyph; its editor setup mirrors App.edit.test.tsx.
 */

afterEach(cleanup);

beforeAll(() => {
  if (!("PointerEvent" in window)) {
    class PE extends MouseEvent { pointerId: number; constructor(t: string, i: PointerEventInit = {}) { super(t, i); this.pointerId = i.pointerId ?? 1; } }
    (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
  }
});

const SCALE = 2;
const trail = () => screen.getAllByLabelText(/^breadcrumbs?$/i)[0]!;
const crumbs = () => Array.from(trail().querySelectorAll("li")).map((li) => (li.textContent ?? "").trim());
const sidebar = () => screen.getAllByLabelText("Views")[0]!;
const sideItem = (name: RegExp) => {
  for (const role of ["link", "button", "menuitem", "tab"]) {
    const hit = within(sidebar()).queryAllByRole(role, { name })[0];
    if (hit) return hit;
  }
  throw new Error(`no sidebar item named ${name}`);
};
const side = (name: RegExp) => fireEvent.click(sideItem(name));
const activeSide = () => (sidebar().querySelector("[aria-current=\"page\"]")?.textContent ?? "").trim();
const backBtn = () => screen.getByRole("button", { name: "Go back" });
const fwdBtn = () => screen.getByRole("button", { name: "Go forward" });
const off = (b: HTMLElement) => (b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true";
const back = () => fireEvent.click(backBtn());
const forward = () => fireEvent.click(fwdBtn());
const heading = (name: string | RegExp) => screen.queryByRole("heading", { name });
const warning = () => screen.queryByText("You have unsaved changes.");

type Writer = (p: string, t: string) => Promise<void>;
const launcher = (extra: Record<string, unknown> = {}) => ({
  start: async () => ({ path: "C:/ws", files: foundryFiles() }),
  openFolder: async () => null,
  writeSource: vi.fn<Writer>().mockResolvedValue(),
  ...extra,
});

const openGlyph = () => fireEvent.click(screen.getByRole("button", { name: "C U+0043 built" }));
const clickEdit = () => fireEvent.click(screen.getByRole("button", { name: "Edit" }));
const toGlyph = () => { side(/Unicode/); openGlyph(); };
const toEdit = () => { toGlyph(); clickEdit(); };
const inEditor = () => screen.queryByTestId("edit-canvas") !== null;

function chooseFont(name: string) {
  const group = ["group", "radiogroup", "toolbar"].map((r) => screen.queryAllByRole(r, { name: /^font$/i })[0]).find(Boolean)!;
  fireEvent.click(["radio", "button"].map((r) => within(group).queryAllByRole(r, { name })[0]).find(Boolean)!);
}

/** Make the open editor dirty with a handle drag, as App.edit.test.tsx does. */
function makeDirty() {
  const svg = screen.getByRole("img", { name: /^C / });
  const [vx, vy, vw, vh] = svg.getAttribute("viewBox")!.split(/\s+/).map(Number) as [number, number, number, number];
  svg.getBoundingClientRect = () => ({ left: 10, top: 20, width: vw * SCALE, height: vh * SCALE, right: 10 + vw * SCALE, bottom: 20 + vh * SCALE, x: 10, y: 20, toJSON() {} }) as DOMRect;
  const client = (fx: number, fy: number) => ({ clientX: 10 + (fx - vx) * SCALE, clientY: 20 + (-fy - vy) * SCALE });
  const num = (el: Element, a: string) => Number(el.getAttribute(a));
  const knot = screen.getByTestId("edit-knot-body-0");
  const k = { x: num(knot, "cx"), y: num(knot, "cy") };
  fireEvent.pointerDown(knot, { pointerId: 1, ...client(k.x, k.y) });
  fireEvent.pointerUp(svg, { pointerId: 1, ...client(k.x, k.y) });
  const h = screen.getByTestId("edit-handle-out");
  const hp = { x: num(h, "cx"), y: num(h, "cy") };
  const d = Math.hypot(hp.x - k.x, hp.y - k.y);
  fireEvent.pointerDown(h, { pointerId: 1, ...client(hp.x, hp.y) });
  fireEvent.pointerMove(svg, { pointerId: 1, ...client(k.x, k.y + 2 * d) });
  fireEvent.pointerUp(svg, { pointerId: 1, ...client(k.x, k.y + 2 * d) });
  expect(screen.getByTestId("edit-status").textContent).toBe("Unsaved changes");
}

describe("header buttons", () => {
  it("Go back and Go forward exist, in the header, and are disabled at the start", () => {
    render(<App />);
    expect(off(backBtn())).toBe(true);
    expect(off(fwdBtn())).toBe(true);
  });
  it("Go back comes before Go forward, and both come before the Typemason title in document order", () => {
    render(<App />);
    const title = screen.getAllByText("Typemason")[0]!;
    const pos = (a: Node, b: Node) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(pos(backBtn(), fwdBtn())).toBeTruthy();
    expect(pos(fwdBtn(), title)).toBeTruthy();
  });
  it("after one navigation Go back is enabled and Go forward is not", () => {
    render(<App />);
    side(/Unicode/);
    expect(off(backBtn())).toBe(false);
    expect(off(fwdBtn())).toBe(true);
  });
});

describe("what records a step", () => {
  it("sidebar items: Overview, Unicode, Diagnostics, and Jobs when present, each one step", () => {
    const jobs = { jobs: () => [], notices: () => [], subscribe: () => () => {}, run: async () => "x", cancel: () => {}, dispose: () => {} };
    render(<App jobs={jobs as never} />);
    side(/Unicode/);
    side(/^Jobs$/);
    side(/Diagnostics/);
    back();
    expect(heading(/^Jobs$/)).toBeTruthy();
    back();
    expect(heading(/^Unicode/)).toBeTruthy();
    back();
    expect(crumbs()).toEqual(["Overview"]);
    expect(off(backBtn())).toBe(true);
  });
  it("opening a glyph from the Unicode list is a step", () => {
    render(<App />);
    side(/Unicode/);
    openGlyph();
    expect(heading("Glyph C (arcs)")).toBeTruthy();
    back();
    expect(heading("Unicode (arcs)")).toBeTruthy();
    expect(heading("Glyph C (arcs)")).toBeNull();
  });
  it("the glyph page's Edit button is a step", () => {
    render(<App />);
    toGlyph();
    clickEdit();
    expect(inEditor()).toBe(true);
    back();
    expect(inEditor()).toBe(false);
    expect(heading("Glyph C (arcs)")).toBeTruthy();
  });
  it("the Unicode and font breadcrumb links are steps", () => {
    render(<App />);
    toGlyph();
    fireEvent.click(within(trail()).getByRole("link", { name: "arcs" }));
    expect(heading("Unicode (arcs)")).toBeTruthy();
    back();
    expect(heading("Glyph C (arcs)")).toBeTruthy();
    fireEvent.click(within(trail()).getByRole("link", { name: "Unicode" }));
    expect(heading("Unicode (arcs)")).toBeTruthy();
    back();
    expect(heading("Glyph C (arcs)")).toBeTruthy();
  });
  it("the Glyph crumb on the edit screen is a step", () => {
    render(<App />);
    toEdit();
    fireEvent.click(within(trail()).getByRole("link", { name: "Glyph C" }));
    expect(inEditor()).toBe(false);
    back();
    expect(inEditor()).toBe(true);
  });
  it("closing the editor (Back to glyph) is a step", () => {
    render(<App />);
    toEdit();
    fireEvent.click(screen.getByRole("button", { name: "Back to glyph" }));
    expect(heading("Glyph C (arcs)")).toBeTruthy();
    back();
    expect(inEditor()).toBe(true);
  });
  it("clicking the page you are already on adds nothing (sidebar, twice)", () => {
    render(<App />);
    side(/Overview/);
    expect(off(backBtn())).toBe(true);
    side(/Unicode/);
    side(/Unicode/);
    back();
    expect(crumbs()).toEqual(["Overview"]);
    expect(off(backBtn())).toBe(true);
  });
  it("choosing a font on the Unicode page adds nothing", () => {
    render(<App />);
    side(/Unicode/);
    chooseFont("straight");
    expect(heading("Unicode (straight)")).toBeTruthy();
    back();
    expect(crumbs()).toEqual(["Overview"]);
    expect(off(backBtn())).toBe(true);
  });
  it("going back and forward adds nothing: back twice then forward twice walks the same three entries", () => {
    render(<App />);
    side(/Unicode/);
    openGlyph();
    back();
    back();
    expect(crumbs()).toEqual(["Overview"]);
    forward();
    expect(heading("Unicode (arcs)")).toBeTruthy();
    forward();
    expect(heading("Glyph C (arcs)")).toBeTruthy();
    expect(off(fwdBtn())).toBe(true);
  });
  it("a new navigation after going back drops the forward entries", () => {
    render(<App />);
    side(/Unicode/);
    side(/Diagnostics/);
    back();
    expect(off(fwdBtn())).toBe(false);
    side(/Overview/);
    expect(off(fwdBtn())).toBe(true);
    back();
    expect(heading("Unicode (arcs)")).toBeTruthy();
  });
});

describe("what going back and forward shows", () => {
  it("the right page, breadcrumb trail and sidebar active item", () => {
    render(<App />);
    toGlyph();
    expect(crumbs()).toHaveLength(3);
    side(/Diagnostics/);
    expect(activeSide()).toMatch(/^Diagnostics/);
    expect(crumbs()).toEqual([expect.stringContaining("Diagnostics")]);
    back();
    expect(heading("Glyph C (arcs)")).toBeTruthy();
    const c = crumbs();
    expect(c).toHaveLength(3);
    expect(c[0]).toContain("Unicode");
    expect(c[1]).toContain("arcs");
    expect(c[2]).toContain("Glyph C");
    expect(activeSide()).toMatch(/^Unicode/);
    back();
    expect(heading(/^Unicode/)).toBeTruthy();
    expect(crumbs()).toHaveLength(1);
    back();
    expect(crumbs()).toEqual(["Overview"]);
    expect(activeSide()).toMatch(/^Overview/);
    forward();
    expect(activeSide()).toMatch(/^Unicode/);
    forward();
    forward();
    expect(heading(/^Diagnostics/)).toBeTruthy();
    expect(activeSide()).toMatch(/^Diagnostics/);
  });
  it("the page is scrolled to the top", () => {
    render(<App />);
    side(/Unicode/);
    side(/Diagnostics/);
    screen.getByTestId("page-scroll").scrollTop = 120;
    back();
    expect(screen.getByTestId("page-scroll").scrollTop).toBe(0);
  });
  it("going back to an edit location shows the editor, fresh and clean", () => {
    render(<App />);
    toEdit();
    side(/Diagnostics/);
    expect(inEditor()).toBe(false);
    back();
    expect(inEditor()).toBe(true);
    expect(heading("Glyph C (arcs)")).toBeNull();
    expect(screen.getByTestId("edit-status").textContent).not.toBe("Unsaved changes");
    expect(crumbs()[3]).toContain("Edit");
  });
  it("going forward to an edit location shows the editor", () => {
    render(<App />);
    toEdit();
    back();
    expect(inEditor()).toBe(false);
    forward();
    expect(inEditor()).toBe(true);
  });
});

describe("keyboard", () => {
  const alt = (key: string, target: Element | Document = document) => fireEvent.keyDown(target, { key, altKey: true });
  it("Alt+ArrowLeft goes back and Alt+ArrowRight goes forward, on the document; handled keys are preventDefault-ed", () => {
    render(<App />);
    side(/Unicode/);
    expect(alt("ArrowLeft")).toBe(false); // fireEvent returns false when preventDefault was called
    expect(crumbs()).toEqual(["Overview"]);
    expect(alt("ArrowRight")).toBe(false);
    expect(heading("Unicode (arcs)")).toBeTruthy();
  });
  it("does nothing when there is nothing to go to", () => {
    render(<App />);
    alt("ArrowLeft");
    alt("ArrowRight");
    expect(crumbs()).toEqual(["Overview"]);
    side(/Unicode/);
    alt("ArrowRight");
    expect(heading("Unicode (arcs)")).toBeTruthy();
  });
  it("plain arrows (no Alt) do nothing", () => {
    render(<App />);
    side(/Unicode/);
    fireEvent.keyDown(document, { key: "ArrowLeft" });
    expect(heading("Unicode (arcs)")).toBeTruthy();
  });
  it("is ignored when focus is in an input, and not preventDefault-ed", () => {
    render(<App />);
    side(/Diagnostics/);
    const box = screen.queryAllByRole("searchbox", { name: /filter/i })[0] ?? screen.getAllByRole("textbox", { name: /filter/i })[0]!;
    (box as HTMLElement).focus();
    expect(alt("ArrowLeft", box)).toBe(true);
    expect(heading(/^Diagnostics/)).toBeTruthy();
    expect(off(backBtn())).toBe(false);
  });
});

describe("mouse buttons", () => {
  it("mouseup button 3 goes back and button 4 goes forward, with preventDefault", () => {
    render(<App />);
    side(/Unicode/);
    expect(fireEvent.mouseUp(document, { button: 3 })).toBe(false);
    expect(crumbs()).toEqual(["Overview"]);
    expect(fireEvent.mouseUp(document, { button: 4 })).toBe(false);
    expect(heading("Unicode (arcs)")).toBeTruthy();
  });
  it("other buttons do nothing", () => {
    render(<App />);
    side(/Unicode/);
    for (const button of [0, 1, 2]) fireEvent.mouseUp(document, { button });
    expect(heading("Unicode (arcs)")).toBeTruthy();
  });
});

describe("unsaved edits", () => {
  const triggers: Array<[string, () => void]> = [
    ["the Go back button", () => back()],
    ["Alt+ArrowLeft", () => { fireEvent.keyDown(document, { key: "ArrowLeft", altKey: true }); }],
    ["mouse button 3", () => { fireEvent.mouseUp(document, { button: 3 }); }],
  ];
  const forwards: Array<[string, () => void]> = [
    ["the Go forward button", () => forward()],
    ["Alt+ArrowRight", () => { fireEvent.keyDown(document, { key: "ArrowRight", altKey: true }); }],
    ["mouse button 4", () => { fireEvent.mouseUp(document, { button: 4 }); }],
  ];
  async function dirtyEditor() {
    render(<App launcher={launcher()} />);
    await screen.findByTestId("count-Part");
    toEdit();
    makeDirty();
  }
  /** An editor, dirty, with a forward entry: Unicode, Glyph, Edit, Glyph (closing), back to Edit, then drag. */
  async function dirtyEditorWithForward() {
    render(<App launcher={launcher()} />);
    await screen.findByTestId("count-Part");
    toEdit();
    fireEvent.click(screen.getByRole("button", { name: "Back to glyph" }));
    back();
    expect(inEditor()).toBe(true);
    makeDirty();
  }

  for (const [name, go] of triggers) {
    it(`${name} from a dirty editor asks first; Keep editing stays and changes nothing`, async () => {
      await dirtyEditor();
      go();
      expect(warning()).toBeTruthy();
      expect(inEditor()).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(warning()).toBeNull();
      expect(inEditor()).toBe(true);
      expect(screen.getByTestId("edit-status").textContent).toBe("Unsaved changes");
      expect(off(backBtn())).toBe(false);
      expect(off(fwdBtn())).toBe(true);
    });
    it(`${name} from a dirty editor: Discard changes goes back to where it was`, async () => {
      await dirtyEditor();
      go();
      fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
      expect(inEditor()).toBe(false);
      expect(heading("Glyph C (arcs)")).toBeTruthy();
      expect(off(fwdBtn())).toBe(false);
    });
    it(`${name}: after Keep editing the history is intact, so a second attempt asks again and lands on the same page`, async () => {
      await dirtyEditor();
      go();
      fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      go();
      expect(warning()).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
      expect(heading("Glyph C (arcs)")).toBeTruthy();
      back();
      expect(heading("Unicode (arcs)")).toBeTruthy();
    });
  }
  for (const [name, go] of forwards) {
    it(`${name} from a dirty editor asks first; Keep editing stays, Discard changes goes forward`, async () => {
      await dirtyEditorWithForward();
      expect(off(fwdBtn())).toBe(false);
      go();
      expect(warning()).toBeTruthy();
      expect(inEditor()).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
      expect(inEditor()).toBe(true);
      expect(off(fwdBtn())).toBe(false);
      expect(off(backBtn())).toBe(false);
      go();
      fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
      expect(inEditor()).toBe(false);
      expect(heading("Glyph C (arcs)")).toBeTruthy();
    });
  }
  it("a clean editor is left by Go back without asking", async () => {
    render(<App launcher={launcher()} />);
    await screen.findByTestId("count-Part");
    toEdit();
    back();
    expect(warning()).toBeNull();
    expect(heading("Glyph C (arcs)")).toBeTruthy();
  });
});

describe("Open folder", () => {
  it("resets the history to a single entry: both buttons are disabled", async () => {
    const again = { path: "D:/ws/again", files: foundryFiles() };
    render(<App launcher={launcher({ openFolder: async () => again })} />);
    await screen.findByTestId("count-Part");
    side(/Unicode/);
    side(/Diagnostics/);
    back();
    expect(off(backBtn())).toBe(false);
    expect(off(fwdBtn())).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Open folder" }));
    await waitFor(() => expect(screen.getByTestId("workspace-path").textContent).toBe("D:/ws/again"));
    expect(off(backBtn())).toBe(true);
    expect(off(fwdBtn())).toBe(true);
  });
  it("a cancelled Open folder (no folder chosen) leaves the history alone", async () => {
    render(<App launcher={launcher()} />);
    await screen.findByTestId("count-Part");
    side(/Unicode/);
    fireEvent.click(screen.getByRole("button", { name: "Open folder" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(off(backBtn())).toBe(false);
  });
});
