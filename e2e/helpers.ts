import { expect, type Page } from "@playwright/test";

/** Opens the editor for glyph C of the sample foundry, the way a person does. */
export async function openEditor(page: Page) {
  await page.goto("/");
  await page.getByRole("link", { name: "Unicode" }).or(page.getByRole("button", { name: "Unicode" })).first().click();
  await page.getByRole("button", { name: "C U+0043 built" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByTestId("edit-canvas")).toBeVisible();
}
