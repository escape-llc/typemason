import { expect, test, type Page } from "@playwright/test";
import { dragBy, goto, openGlyph } from "./util.ts";
import { openEditor } from "./helpers.ts";

// Issue #122, Contract: back/forward navigation, in a real browser: header buttons, Alt+Left/Right, mouse buttons 3 and 4
// (Playwright's mouse has no back/forward buttons, so a real MouseEvent is dispatched on the document), and the dirty-editor guard.
const back = (page: Page) => page.getByRole("button", { name: "Go back", exact: true });
const fwd = (page: Page) => page.getByRole("button", { name: "Go forward", exact: true });
const btn = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const crumbs = (page: Page) => page.getByRole("list", { name: "Breadcrumbs" }).getByRole("listitem");
const mouseButton = (page: Page, button: 3 | 4) =>
  page.evaluate((b) => {
    const e = new MouseEvent("mouseup", { button: b, bubbles: true, cancelable: true });
    document.dispatchEvent(e);
    return e.defaultPrevented;
  }, button);
const dirty = async (page: Page) => {
  await page.getByTestId("edit-knot-body-0").click();
  await dragBy(page, page.getByTestId("edit-handle-out"), 50, 50);
  await expect(page.getByTestId("edit-status")).toHaveText("Unsaved changes");
};

test("the buttons are disabled at the start, enable after a navigation and walk Overview / Unicode / glyph", async ({ page }) => {
  await page.goto("/");
  await expect(back(page)).toBeDisabled();
  await expect(fwd(page)).toBeDisabled();
  await goto(page, "Unicode");
  await expect(back(page)).toBeEnabled();
  await expect(fwd(page)).toBeDisabled();
  await page.getByRole("button", { name: "C U+0043 built" }).click();
  await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
  await back(page).click();
  await expect(page.getByRole("heading", { name: "Unicode (arcs)" })).toBeVisible();
  await expect(crumbs(page)).toHaveText([/^Unicode/]);
  await back(page).click();
  await expect(crumbs(page)).toHaveText(["Overview"]);
  await expect(back(page)).toBeDisabled();
  await expect(fwd(page)).toBeEnabled();
  await fwd(page).click();
  await fwd(page).click();
  await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
  await expect(crumbs(page)).toHaveText([/^Unicode/, /^arcs/, /^Glyph C$/]);
  await expect(fwd(page)).toBeDisabled();
});

test("the sidebar's active item follows Back and Forward", async ({ page }) => {
  await page.goto("/");
  await goto(page, "Diagnostics");
  await back(page).click();
  await expect(page.getByRole("navigation", { name: "Views" }).locator("[aria-current=page]")).toHaveText(/^Overview/);
  await fwd(page).click();
  await expect(page.getByRole("navigation", { name: "Views" }).locator("[aria-current=page]")).toHaveText(/^Diagnostics/);
});

test("clicking the current page and choosing a Unicode font add no step", async ({ page }) => {
  await page.goto("/");
  await goto(page, "Overview");
  await expect(back(page)).toBeDisabled();
  await goto(page, "Unicode");
  await page.getByRole("radio", { name: "straight" }).click();
  await expect(page.getByRole("heading", { name: "Unicode (straight)" })).toBeVisible();
  await back(page).click();
  await expect(crumbs(page)).toHaveText(["Overview"]);
  await expect(back(page)).toBeDisabled();
});

test("a new navigation after Back drops the forward entries", async ({ page }) => {
  await page.goto("/");
  await goto(page, "Unicode");
  await back(page).click();
  await expect(fwd(page)).toBeEnabled();
  await goto(page, "Diagnostics");
  await expect(fwd(page)).toBeDisabled();
});

test("going back to an edit location opens the editor", async ({ page }) => {
  await openEditor(page);
  await goto(page, "Diagnostics");
  await expect(page.getByTestId("edit-canvas")).toHaveCount(0);
  await back(page).click();
  await expect(page.getByTestId("edit-canvas")).toBeVisible();
  await expect(crumbs(page)).toHaveText([/^Unicode/, /^arcs/, /^Glyph C/, /^Edit$/]);
});

test("Alt+ArrowLeft goes back and Alt+ArrowRight goes forward", async ({ page }) => {
  await openGlyph(page);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page.getByRole("heading", { name: "Unicode (arcs)" })).toBeVisible();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
  const url = page.url();
  await page.keyboard.press("Alt+ArrowLeft");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(crumbs(page)).toHaveText(["Overview"]);
  await page.keyboard.press("Alt+ArrowLeft"); // nothing to go to: stays in the app
  expect(page.url()).toBe(url);
  await expect(crumbs(page)).toHaveText(["Overview"]);
});

test("Alt+ArrowLeft is ignored while typing in a field", async ({ page }) => {
  await page.goto("/");
  await goto(page, "Diagnostics");
  await page.getByRole("searchbox", { name: /filter/i }).or(page.getByRole("textbox", { name: /filter/i })).first().click();
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(page.getByRole("heading", { name: /^Diagnostics/ })).toBeVisible();
  await expect(back(page)).toBeEnabled();
});

test("mouse back (button 3) and forward (button 4) navigate in the app and are preventDefault-ed; the browser never leaves", async ({ page }) => {
  await page.goto("/");
  const url = page.url();
  await goto(page, "Unicode");
  expect(await mouseButton(page, 3)).toBe(true);
  await expect(crumbs(page)).toHaveText(["Overview"]);
  expect(await mouseButton(page, 4)).toBe(true);
  await expect(page.getByRole("heading", { name: "Unicode (arcs)" })).toBeVisible();
  expect(page.url()).toBe(url);
  await page.getByRole("button", { name: "C U+0043 built" }).click();
  await mouseButton(page, 3);
  await mouseButton(page, 3);
  await mouseButton(page, 3); // past the start
  await expect(crumbs(page)).toHaveText(["Overview"]);
  expect(page.url()).toBe(url);
});

test.describe("dirty editor", () => {
  const ways: Array<[string, (p: Page) => Promise<unknown>]> = [
    ["Go back button", (p) => back(p).click()],
    ["Alt+ArrowLeft", (p) => p.keyboard.press("Alt+ArrowLeft")],
    ["mouse button 3", (p) => mouseButton(p, 3)],
  ];
  for (const [name, go] of ways) {
    test(`${name}: asks first; Keep editing stays with the edit and the history unchanged`, async ({ page }) => {
      await openEditor(page);
      await dirty(page);
      await go(page);
      await expect(page.getByText("You have unsaved changes.")).toBeVisible();
      await expect(page.getByTestId("edit-canvas")).toBeVisible();
      await btn(page, "Keep editing").click();
      await expect(page.getByText("You have unsaved changes.")).toBeHidden();
      await expect(page.getByTestId("edit-status")).toHaveText("Unsaved changes");
      await expect(back(page)).toBeEnabled();
    });
    test(`${name}: Discard changes goes back to the glyph page`, async ({ page }) => {
      await openEditor(page);
      await dirty(page);
      await go(page);
      await btn(page, "Discard changes").click();
      await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
      await expect(page.getByTestId("edit-canvas")).toHaveCount(0);
    });
  }
  test("Go forward and Alt+ArrowRight from a dirty editor ask first, and Discard changes goes forward", async ({ page }) => {
    await openEditor(page);
    await btn(page, "Back to glyph").click();
    await back(page).click();
    await expect(page.getByTestId("edit-canvas")).toBeVisible();
    await dirty(page);
    await fwd(page).click();
    await expect(page.getByText("You have unsaved changes.")).toBeVisible();
    await btn(page, "Keep editing").click();
    await expect(page.getByTestId("edit-canvas")).toBeVisible();
    await page.keyboard.press("Alt+ArrowRight");
    await expect(page.getByText("You have unsaved changes.")).toBeVisible();
    await btn(page, "Discard changes").click();
    await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
  });
});
