import { expect, test } from "@playwright/test";
import { openEditor } from "./helpers.ts";

test("a real mouse click on a knot makes it active (regression: pointer-capture click)", async ({ page }) => {
  await openEditor(page);
  const knot = page.getByTestId("edit-knot-body-1");
  await expect(knot).toHaveAttribute("data-active", "false");
  await knot.click();
  await expect(knot).toHaveAttribute("data-active", "true");
  await expect(page.getByTestId("edit-handle-out")).toBeVisible();
});
