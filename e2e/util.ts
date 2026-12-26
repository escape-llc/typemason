import { expect, type Locator, type Page } from "@playwright/test";

export async function goto(page: Page, view: "Overview" | "Unicode" | "Diagnostics") {
  if (page.url() === "about:blank") await page.goto("/");
  await page.getByRole("link", { name: new RegExp(`^${view}`) }).first().click();
}
export async function openGlyph(page: Page) {
  await page.goto("/");
  await goto(page, "Unicode");
  await page.getByRole("button", { name: "C U+0043 built" }).click();
  await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
}
export const centre = async (l: Locator) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
/** A real mouse drag from the centre of `l` by (dx, dy) screen pixels, in several steps. */
export async function dragBy(page: Page, l: Locator, dx: number, dy: number, steps = 8) {
  const c = await centre(l);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + dx, c.y + dy, { steps });
  await page.mouse.up();
}
/** Layers present in a glyph drawing (the `data-layer` groups). */
export const layers = (page: Page) => page.locator("svg[role=img] g[data-layer]").evaluateAll((e) => e.map((x) => x.getAttribute("data-layer")));
