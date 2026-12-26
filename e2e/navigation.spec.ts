import { expect, test } from "@playwright/test";
import { goto, openGlyph } from "./util.ts";
import { openEditor } from "./helpers.ts";

// Contracts: issue #94 (app chrome, breadcrumb), #96, #122.
// Each non-last item carries a trailing separator character, so the items are matched as prefixes.
const crumbs = (page: import("@playwright/test").Page) => page.getByRole("list", { name: "Breadcrumbs" }).getByRole("listitem");

test("the app opens on Overview with the document counts of the sample foundry", async ({ page }) => {
  await page.goto("/");
  await expect(crumbs(page)).toHaveText(["Overview"]);
  for (const [k, n] of Object.entries({ Part: 24, Filter: 5, Glyph: 76, Flavor: 6, Font: 4 })) await expect(page.getByText(`${k}: ${n}`)).toBeVisible();
});

test("the sidebar has Overview, Unicode and Diagnostics (with the count) and each opens its page", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Diagnostics (9)" })).toBeVisible();
  await goto(page, "Unicode");
  await expect(page.getByRole("heading", { name: "Unicode (arcs)" })).toBeVisible();
  await expect(crumbs(page)).toHaveText(["Unicode"]);
  await goto(page, "Diagnostics");
  await expect(page.getByRole("heading", { name: "Diagnostics (9, 0 error)" })).toBeVisible();
  await goto(page, "Overview");
  await expect(page.getByText("Part: 24")).toBeVisible();
});

test("the sidebar collapses to an icon rail and expands again", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Unicode" })).toBeVisible();
});

test("the glyph page trail is Unicode / arcs / Glyph C; Unicode and arcs are links, Glyph C is current", async ({ page }) => {
  await openGlyph(page);
  await expect(crumbs(page)).toHaveText([/^Unicode/, /^arcs/, /^Glyph C$/]);
  await expect(page.getByRole("list", { name: "Breadcrumbs" }).getByRole("link")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
});

test("the Unicode crumb returns to the Unicode list", async ({ page }) => {
  await openGlyph(page);
  await page.getByRole("list", { name: "Breadcrumbs" }).getByRole("link", { name: "Unicode" }).click();
  await expect(page.getByRole("heading", { name: "Unicode (arcs)" })).toBeVisible();
});

test("the font crumb returns to the Unicode list with that font selected", async ({ page }) => {
  await page.goto("/");
  await goto(page, "Unicode");
  await page.getByRole("radio", { name: "straight" }).click();
  await page.getByRole("button", { name: /U\+[0-9A-F]{4} built$/ }).first().click();
  await expect(crumbs(page).nth(1)).toHaveText(/^straight/);
  await page.getByRole("list", { name: "Breadcrumbs" }).getByRole("link", { name: "straight" }).click();
  await expect(page.getByRole("heading", { name: "Unicode (straight)" })).toBeVisible();
});

test("the editor trail is Unicode / arcs / Glyph C / Edit; the Glyph C crumb returns to the glyph page", async ({ page }) => {
  await openEditor(page);
  await expect(crumbs(page)).toHaveText([/^Unicode/, /^arcs/, /^Glyph C/, /^Edit$/]);
  await page.getByRole("list", { name: "Breadcrumbs" }).getByRole("link", { name: "Glyph C" }).click();
  await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
  await expect(page.getByTestId("edit-canvas")).toHaveCount(0);
});

test("a sidebar click closes an open glyph and an open editor", async ({ page }) => {
  await openGlyph(page);
  await goto(page, "Diagnostics");
  await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toHaveCount(0);
  await openEditor(page);
  await goto(page, "Overview");
  await expect(page.getByTestId("edit-canvas")).toHaveCount(0);
});

test("after leaving the editor, opening a glyph again shows the glyph page, not the editor", async ({ page }) => {
  await openEditor(page);
  await goto(page, "Unicode");
  await page.getByRole("button", { name: "C U+0043 built" }).click();
  await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
  await expect(page.getByTestId("edit-canvas")).toHaveCount(0);
});

test("Open folder needs the desktop shell: it is not offered in the browser", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open folder" })).toHaveCount(0);
});
