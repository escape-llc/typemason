import { expect, test, type Page } from "@playwright/test";
import { centre, dragBy, goto } from "./util.ts";
import { openEditor } from "./helpers.ts";

// Contract: issue #122 (Contract for PR 2, the click bug report, snapping), real mouse and keyboard only.
test.beforeEach(async ({ page }) => { await openEditor(page); });

const knot = (page: Page, n: number) => page.getByTestId(`edit-knot-body-${n}`);
const status = (page: Page) => page.getByTestId("edit-status");
const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const nums = async (page: Page) => {
  const t = (await page.getByTestId("edit-panel-knot").innerText()).replace(/\s+/g, " ");
  return { dir: Number(/dir (-?[\d.]+)/.exec(t)![1]), tension: Number(/tension ([\d.]+)/.exec(t)![1]) };
};
/** Select the head knot and drag its out handle by (dx, dy) screen pixels. */
async function dragOut(page: Page, dx = 50, dy = 50) {
  await knot(page, 0).click();
  await dragBy(page, page.getByTestId("edit-handle-out"), dx, dy);
}
/** A real press on a knot with `jitter` pixels of mouse movement before the release. */
async function pressKnot(page: Page, n: number, jitter: Array<[number, number]>) {
  const c = await centre(knot(page, n));
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  for (const [dx, dy] of jitter) await page.mouse.move(c.x + dx, c.y + dy);
  await page.mouse.up();
}
const active = (page: Page, n: number) => knot(page, n).getAttribute("data-active");

test.describe("canvas and selection", () => {
  test("the editor opens with a large canvas, all five knots, nothing active and the select hint", async ({ page }) => {
    const box = (await page.getByTestId("edit-canvas").boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(32 * 16 - 1);
    for (let i = 0; i < 5; i++) await expect(knot(page, i)).toHaveAttribute("data-active", "false");
    await expect(page.getByTestId("edit-panel")).toContainText("Select a knot to edit its handles.");
    await expect(page.getByTestId("edit-handle-out")).toHaveCount(0);
    await expect(status(page)).toHaveText("Saved");
  });

  test("a real click on a knot activates it, shows its handles and fills the panel", async ({ page }) => {
    await knot(page, 1).click();
    await expect(knot(page, 1)).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("edit-handle-out")).toBeVisible();
    await expect(page.getByTestId("edit-handle-in")).toBeVisible();
    await expect(page.getByTestId("edit-panel-knot")).toContainText("body / crown");
    await expect(page.getByTestId("edit-panel")).toContainText("Drag a handle to rotate it and scale its length.");
  });

  test("only existing handles are drawn: the first knot has only an out handle, the last only an in handle", async ({ page }) => {
    await knot(page, 0).click();
    await expect(page.getByTestId("edit-handle-out")).toBeVisible();
    await expect(page.getByTestId("edit-handle-in")).toHaveCount(0);
    await knot(page, 4).click();
    await expect(page.getByTestId("edit-handle-in")).toBeVisible();
    await expect(page.getByTestId("edit-handle-out")).toHaveCount(0);
  });

  test("clicking the active knot again clears it", async ({ page }) => {
    await knot(page, 1).click();
    await knot(page, 1).click();
    await expect(knot(page, 1)).toHaveAttribute("data-active", "false");
    await expect(page.getByTestId("edit-handle-out")).toHaveCount(0);
  });

  test("clicking another knot moves the active mark: only one knot is active", async ({ page }) => {
    await knot(page, 1).click();
    await knot(page, 2).click();
    await expect(knot(page, 2)).toHaveAttribute("data-active", "true");
    await expect(knot(page, 1)).toHaveAttribute("data-active", "false");
    await expect(page.locator("[data-testid^=edit-knot-][data-active=true]")).toHaveCount(1);
  });

  test("a real click on empty canvas clears the active knot, the first time", async ({ page }) => {
    await knot(page, 1).click();
    const box = (await page.getByTestId("edit-canvas").boundingBox())!;
    await page.mouse.click(box.x + 8, box.y + 8);
    await expect(knot(page, 1)).toHaveAttribute("data-active", "false");
    await expect(page.getByTestId("edit-panel")).toContainText("Select a knot to edit its handles.");
  });

  test("mouse jitter of 1 to 3 px on a knot still selects it", async ({ page }) => {
    for (const j of [[[1, 0]], [[2, 1]], [[3, 0], [3, 2]], [[2, 2], [0, 0]]] as Array<Array<[number, number]>>) {
      await pressKnot(page, 2, j);
      await expect(knot(page, 2)).toHaveAttribute("data-active", "true");
      await pressKnot(page, 2, j); // and again toggles it off
      await expect(knot(page, 2)).toHaveAttribute("data-active", "false");
    }
  });

  test("a movement of 4 px or more is a drag: it does not toggle the knot", async ({ page }) => {
    await pressKnot(page, 2, [[5, 0]]);
    await expect(knot(page, 2)).toHaveAttribute("data-active", "false");
    await pressKnot(page, 2, [[2, 2]]);
    await expect(knot(page, 2)).toHaveAttribute("data-active", "true");
    await pressKnot(page, 2, [[0, 6]]);
    await expect(knot(page, 2)).toHaveAttribute("data-active", "true");
  });

  test("the master group switches the drawing and keeps the edit session", async ({ page }) => {
    await dragOut(page);
    await page.getByRole("radio", { name: "bold", exact: true }).click();
    await expect(page.getByRole("img", { name: "C bold" })).toBeVisible();
    await expect(status(page)).toHaveText("Unsaved changes");
    await expect(btn(page, "Undo")).toBeEnabled();
  });
});

test.describe("handles", () => {
  test("dragging the out handle changes dir or tension, shows Unsaved changes and enables Undo and Save", async ({ page }) => {
    await knot(page, 0).click();
    const before = await nums(page);
    await dragBy(page, page.getByTestId("edit-handle-out"), 50, 50);
    const after = await nums(page);
    expect(after.dir !== before.dir || after.tension !== before.tension).toBe(true);
    await expect(status(page)).toHaveText("Unsaved changes");
    await expect(btn(page, "Undo")).toBeEnabled();
    await expect(btn(page, "Save")).toBeEnabled();
    await expect(btn(page, "Redo")).toBeDisabled();
  });

  test("the knot stays active after a handle drag", async ({ page }) => {
    await dragOut(page);
    await expect(knot(page, 0)).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("edit-handle-out")).toBeVisible();
  });

  test("dragging an in handle edits too", async ({ page }) => {
    await knot(page, 3).click();
    const before = await nums(page);
    const h = page.getByTestId("edit-handle-in");
    await dragBy(page, h, 0, 60);
    expect(await nums(page)).not.toEqual(before);
  });

  test("a handle press without moving changes nothing", async ({ page }) => {
    await knot(page, 0).click();
    const c = await centre(page.getByTestId("edit-handle-out"));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.up();
    await expect(status(page)).toHaveText("Saved");
    await expect(btn(page, "Undo")).toBeDisabled();
    await expect(knot(page, 0)).toHaveAttribute("data-active", "true");
  });
});

test.describe("undo, redo, save", () => {
  test("initially Undo, Redo and Save are disabled and status is Saved", async ({ page }) => {
    for (const n of ["Undo", "Redo", "Save"]) await expect(btn(page, n)).toBeDisabled();
    await expect(btn(page, "Back to glyph")).toBeEnabled();
    await expect(status(page)).toHaveText("Saved");
  });

  test("Undo restores the clean state and enables Redo; Redo brings the edit back", async ({ page }) => {
    await knot(page, 0).click();
    const before = await nums(page);
    await dragBy(page, page.getByTestId("edit-handle-out"), 50, 50);
    const edited = await nums(page);
    await btn(page, "Undo").click();
    await expect(status(page)).toHaveText("Saved");
    expect(await nums(page)).toEqual(before);
    await expect(btn(page, "Redo")).toBeEnabled();
    await btn(page, "Redo").click();
    await expect(status(page)).toHaveText("Unsaved changes");
    expect(await nums(page)).toEqual(edited);
  });

  const shortcuts = async (page: Page) => {
    await page.keyboard.press("Control+z");
    await expect(status(page)).toHaveText("Saved");
    await page.keyboard.press("Control+y");
    await expect(status(page)).toHaveText("Unsaved changes");
    await page.keyboard.press("Control+z");
    await expect(status(page)).toHaveText("Saved");
    await page.keyboard.press("Control+Shift+z");
    await expect(status(page)).toHaveText("Unsaved changes");
  };

  test("Ctrl+Z undoes, Ctrl+Y and Ctrl+Shift+Z redo, with keyboard focus inside the editor (on a toolbar control)", async ({ page }) => {
    await dragOut(page);
    await page.getByRole("radio", { name: "regular", exact: true }).focus();
    await shortcuts(page);
  });

  // After a real mouse drag the focus is on <body> (the svg is not focusable), outside the editor root that listens for keys.
  test("Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z work right after a mouse drag, without first clicking a button", async ({ page }) => {
    await dragOut(page);
    await shortcuts(page);
  });

  test("several edits undo one at a time, and a new edit after an undo drops the redo", async ({ page }) => {
    await dragOut(page, 40, 40);
    await dragBy(page, page.getByTestId("edit-handle-out"), -30, 20);
    await btn(page, "Undo").click();
    await expect(status(page)).toHaveText("Unsaved changes");
    await btn(page, "Undo").click();
    await expect(status(page)).toHaveText("Saved");
    await expect(btn(page, "Redo")).toBeEnabled();
    await dragBy(page, page.getByTestId("edit-handle-out"), 30, 30);
    await expect(btn(page, "Redo")).toBeDisabled();
  });

  test("the active knot stays active through undo and redo", async ({ page }) => {
    await dragOut(page);
    await btn(page, "Undo").click();
    await expect(knot(page, 0)).toHaveAttribute("data-active", "true");
    await btn(page, "Redo").click();
    await expect(knot(page, 0)).toHaveAttribute("data-active", "true");
  });

  test("Save makes the status Saved and disables Save; Undo afterwards makes it dirty again", async ({ page }) => {
    await dragOut(page);
    await btn(page, "Save").click();
    await expect(status(page)).toHaveText("Saved");
    await expect(btn(page, "Save")).toBeDisabled();
    await btn(page, "Undo").click();
    await expect(status(page)).toHaveText("Unsaved changes");
  });

  test("a saved edit is in the workspace: leaving and opening Edit again shows the edited numbers", async ({ page }) => {
    await knot(page, 0).click();
    await dragBy(page, page.getByTestId("edit-handle-out"), 50, 50);
    const edited = await nums(page);
    await btn(page, "Save").click();
    await expect(status(page)).toHaveText("Saved");
    await btn(page, "Back to glyph").click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await knot(page, 0).click();
    expect(await nums(page)).toEqual(edited);
  });
});

test.describe("leaving the editor", () => {
  test("Back to glyph with nothing changed returns at once", async ({ page }) => {
    await btn(page, "Back to glyph").click();
    await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
  });

  test("Back to glyph with unsaved changes warns and offers Discard changes and Keep editing", async ({ page }) => {
    await dragOut(page);
    await btn(page, "Back to glyph").click();
    await expect(page.getByText("You have unsaved changes.")).toBeVisible();
    await expect(page.getByTestId("edit-canvas")).toBeVisible();
    await expect(btn(page, "Discard changes")).toBeVisible();
    await expect(btn(page, "Keep editing")).toBeVisible();
  });

  test("Keep editing hides the warning and keeps the edit", async ({ page }) => {
    await dragOut(page);
    await btn(page, "Back to glyph").click();
    await btn(page, "Keep editing").click();
    await expect(page.getByText("You have unsaved changes.")).toBeHidden();
    await expect(status(page)).toHaveText("Unsaved changes");
  });

  test("Discard changes returns to the glyph page and the edit is gone when editing again", async ({ page }) => {
    await knot(page, 0).click();
    const before = await nums(page);
    await dragBy(page, page.getByTestId("edit-handle-out"), 50, 50);
    await btn(page, "Back to glyph").click();
    await btn(page, "Discard changes").click();
    await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await knot(page, 0).click();
    expect(await nums(page)).toEqual(before);
  });

  test("after Save, Back to glyph returns at once", async ({ page }) => {
    await dragOut(page);
    await btn(page, "Save").click();
    await expect(status(page)).toHaveText("Saved");
    await btn(page, "Back to glyph").click();
    await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
  });

  // Owner request: leaving a dirty editor by breadcrumb or sidebar should be guarded.
  test("leaving a dirty editor through the Glyph C breadcrumb is guarded", async ({ page }) => {
    await dragOut(page);
    await page.getByRole("list", { name: "Breadcrumbs" }).getByRole("link", { name: "Glyph C" }).click();
    await expect(page.getByTestId("edit-canvas")).toBeVisible();
    await expect(page.getByText("You have unsaved changes.")).toBeVisible();
  });

  test("leaving a dirty editor through the sidebar is guarded", async ({ page }) => {
    await dragOut(page);
    await goto(page, "Diagnostics");
    await expect(page.getByTestId("edit-canvas")).toBeVisible();
    await expect(page.getByText("You have unsaved changes.")).toBeVisible();
  });
});

// Leaving a dirty editor from outside it (sidebar, breadcrumb): the app-level guard.
test.describe("app-level leave guard", () => {
  const crumb = (page: Page, name: string) => page.getByRole("list", { name: "Breadcrumbs" }).getByRole("link", { name });
  const leaves: Array<{ name: string; go: (p: Page) => Promise<void>; dest: (p: Page) => ReturnType<Page["getByRole"]> }> = [
    { name: "the sidebar Diagnostics item", go: (p) => goto(p, "Diagnostics"), dest: (p) => p.getByRole("heading", { name: /^Diagnostics/ }) },
    { name: "the sidebar Overview item", go: (p) => goto(p, "Overview"), dest: (p) => p.getByText("Part: 24") as never },
    { name: "the Unicode crumb", go: (p) => crumb(p, "Unicode").click(), dest: (p) => p.getByRole("heading", { name: "Unicode (arcs)" }) },
    { name: "the font crumb (arcs)", go: (p) => crumb(p, "arcs").click(), dest: (p) => p.getByRole("heading", { name: "Unicode (arcs)" }) },
    { name: "the Glyph C crumb", go: (p) => crumb(p, "Glyph C").click(), dest: (p) => p.getByRole("heading", { name: "Glyph C (arcs)" }) },
  ];

  for (const l of leaves) {
    test(`${l.name}: with unsaved changes the editor stays and the alert offers Discard changes and Keep editing`, async ({ page }) => {
      await dragOut(page);
      await l.go(page);
      await expect(page.getByText("You have unsaved changes.")).toBeVisible();
      await expect(page.getByTestId("edit-canvas")).toBeVisible();
      await expect(btn(page, "Discard changes")).toBeVisible();
      await expect(btn(page, "Keep editing")).toBeVisible();
    });

    test(`${l.name}: Keep editing dismisses the alert and keeps the edit and the Unsaved status`, async ({ page }) => {
      await knot(page, 0).click();
      await dragBy(page, page.getByTestId("edit-handle-out"), 50, 50);
      const edited = await nums(page);
      await l.go(page);
      await btn(page, "Keep editing").click();
      await expect(page.getByText("You have unsaved changes.")).toBeHidden();
      await expect(page.getByTestId("edit-canvas")).toBeVisible();
      await expect(status(page)).toHaveText("Unsaved changes");
      await expect(btn(page, "Undo")).toBeEnabled();
      expect(await nums(page)).toEqual(edited);
    });

    test(`${l.name}: Discard changes leaves for the destination and the edit is gone when you come back`, async ({ page }) => {
      await knot(page, 0).click();
      const before = await nums(page);
      await dragBy(page, page.getByTestId("edit-handle-out"), 50, 50);
      await l.go(page);
      await btn(page, "Discard changes").click();
      await expect(page.getByTestId("edit-canvas")).toHaveCount(0);
      await expect(l.dest(page).first()).toBeVisible();
      await expect(page.getByText("You have unsaved changes.")).toHaveCount(0);
      // Come back to the glyph and open Edit again: the unedited text.
      if ((await page.getByRole("heading", { name: "Glyph C (arcs)" }).count()) === 0) {
        await goto(page, "Unicode");
        await page.getByRole("button", { name: "C U+0043 built" }).click();
      }
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      await expect(status(page)).toHaveText("Saved");
      await knot(page, 0).click();
      expect(await nums(page)).toEqual(before);
    });
  }

  test("a clean editor is left at once through the sidebar, with no alert", async ({ page }) => {
    await goto(page, "Diagnostics");
    await expect(page.getByRole("heading", { name: /^Diagnostics/ })).toBeVisible();
    await expect(page.getByText("You have unsaved changes.")).toHaveCount(0);
  });

  test("after Save the editor is clean, so a crumb leaves at once", async ({ page }) => {
    await dragOut(page);
    await btn(page, "Save").click();
    await expect(status(page)).toHaveText("Saved");
    await crumb(page, "arcs").click();
    await expect(page.getByRole("heading", { name: "Unicode (arcs)" })).toBeVisible();
    await expect(page.getByText("You have unsaved changes.")).toHaveCount(0);
  });
});
