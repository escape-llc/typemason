import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { App } from "./App.tsx";
import { foundryFiles, glyphSource, loadFoundry } from "./foundry.ts";

/*
 * Independent test for issue #161, law PR12 (and PR11 through the real App): App's `inspectSource` must not return null when the edited
 * files load but the Font cannot be bound. It returns an Inspected with no instances and the load/bind errors, so the editor can say why.
 * Observed through the editor: j `hook` `length` set to `300` (bind refuses it) shows an alert holding each error that loading the edited
 * file set adds over the unedited one (found here with loadFoundry), plus the glyph, instance and param.
 */

afterEach(cleanup);

beforeAll(() => {
  if (!("PointerEvent" in window)) {
    class PE extends MouseEvent { pointerId: number; constructor(t: string, i: PointerEventInit = {}) { super(t, i); this.pointerId = i.pointerId ?? 1; } }
    (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
  }
});

function navTo(name: RegExp) {
  for (const role of ["link", "button", "menuitem", "tab"]) {
    const hit = screen.queryAllByRole(role, { name })[0];
    if (hit) { fireEvent.click(hit); return; }
  }
  throw new Error(`no sidebar item named ${name}`);
}

describe("PR12: the app's editor says why the foundry refused an edit", () => {
  it("j hook length 300 in the real App: the alert holds glyph, instance, param and each added bind error", () => {
    const files = foundryFiles();
    const file = glyphSource(files, "j")!;
    const edited = file.text.replace("length: x_height - descender - r - stem / 2 - hairline / 2 + overshoot,", "length: 300,");
    expect(edited).not.toBe(file.text);
    const errs = (text: string) => loadFoundry(files.map((f) => (f === file ? { ...f, text } : f))).diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
    const before = new Set(errs(file.text));
    const added = [...new Set(errs(edited))].filter((m) => !before.has(m));
    expect(added.length).toBeGreaterThan(0);

    render(<App />);
    navTo(/Unicode/);
    fireEvent.click(screen.getByRole("button", { name: /^j U\+006A/ }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const field = screen.getByRole("textbox", { name: "hook length" });
    fireEvent.change(field, { target: { value: "300" } });
    fireEvent.keyDown(field, { key: "Enter", code: "Enter" });
    const text = screen.queryAllByRole("alert").filter((a) => !a.hasAttribute("data-ai-testid")).map((a) => a.textContent ?? "").join(" | ");
    for (const part of ["j", "hook", "length", "300", ...added]) expect(text).toContain(part);
    expect(text).not.toContain("refuses to build");
    expect(screen.getByTestId("edit-status").textContent).toBe("Saved");
  });
});
