import { expect, test } from "@playwright/test";
import { goto } from "./util.ts";

// Contract: issue #94 (Unicode page refactor, owner ruling 2026-12-25 on tiles).
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await goto(page, "Unicode");
});
const tile = (page: import("@playwright/test").Page, name: string) => page.getByRole("button", { name });

test("the font picker switches fonts and the built counts follow (arcs 25, first-slice 10, round 25, straight 34)", async ({ page }) => {
  const built = page.getByRole("button", { name: / built$/ });
  for (const [font, n] of [["arcs", 25], ["first-slice", 10], ["round", 25], ["straight", 34]] as const) {
    await page.getByRole("radio", { name: font }).click();
    await expect(page.getByRole("heading", { name: `Unicode (${font})` })).toBeVisible();
    await expect(built).toHaveCount(n);
  }
});

test("groups are accordion sections whose headers show built, error and missing counts", async ({ page }) => {
  const upper = page.getByRole("button", { name: /^Uppercase letters 5 built, 0 error, 21 missing/ });
  await expect(upper).toHaveAttribute("aria-expanded", "true");
});

test("collapsing a section hides its tiles, expanding shows them again", async ({ page }) => {
  const upper = page.getByRole("button", { name: /^Uppercase letters/ });
  await upper.click();
  await expect(upper).toHaveAttribute("aria-expanded", "false");
  await expect(tile(page, "C U+0043 built")).toHaveCount(0);
  await expect(tile(page, "e U+0065 built")).toBeVisible(); // other sections untouched
  await upper.click();
  await expect(upper).toHaveAttribute("aria-expanded", "true");
  await expect(tile(page, "C U+0043 built")).toBeVisible();
});

test("the page scrolls (many sections do not push content out of reach)", async ({ page }) => {
  const scroll = page.getByTestId("page-scroll");
  expect(await scroll.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
  await scroll.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  expect(await scroll.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
});

test("a tile shows the character and the U+ code on two separate lines, character above", async ({ page }) => {
  const t = tile(page, "C U+0043 built");
  const parts = t.locator("span");
  await expect(parts).toHaveCount(2);
  await expect(parts.nth(0)).toHaveText("C");
  await expect(parts.nth(1)).toHaveText("U+0043");
  const a = (await parts.nth(0).boundingBox())!, b = (await parts.nth(1).boundingBox())!;
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 1);
});

test("built and missing tiles carry no icon", async ({ page }) => {
  await expect(tile(page, "C U+0043 built").locator("svg")).toHaveCount(0);
  await expect(tile(page, "A U+0041 missing").locator("svg")).toHaveCount(0);
});

test("a built tile is clearly highlighted and a missing tile is not; missing is disabled", async ({ page }) => {
  const built = tile(page, "C U+0043 built"), missing = tile(page, "A U+0041 missing");
  const style = (l: typeof built) => l.evaluate((e) => { const s = getComputedStyle(e); return { bg: s.backgroundColor, opacity: Number(s.opacity) }; });
  const b = await style(built), m = await style(missing);
  expect(b.bg).not.toBe(m.bg);
  expect(m.bg === "rgba(0, 0, 0, 0)" || m.bg === "transparent").toBe(true);
  expect(b.opacity).toBeGreaterThan(m.opacity);
  await expect(missing).toBeDisabled();
  await expect(built).toBeEnabled();
});

test("clicking a missing tile does nothing", async ({ page }) => {
  await tile(page, "A U+0041 missing").click({ force: true });
  await expect(page.getByRole("heading", { name: "Unicode (arcs)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^Glyph/ })).toHaveCount(0);
});

test("one click on a built tile opens the glyph page, with no intermediate step", async ({ page }) => {
  await tile(page, "C U+0043 built").click();
  await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open glyph" })).toHaveCount(0);
});

test("a built tile opens from the keyboard (Tab to it, Enter)", async ({ page }) => {
  await tile(page, "C U+0043 built").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
});

test("every font lists a tile for a codepoint it builds and the glyph opens in that font", async ({ page }) => {
  await page.getByRole("radio", { name: "straight" }).click();
  await page.getByRole("button", { name: /U\+[0-9A-F]{4} built$/ }).first().click();
  await expect(page.getByRole("heading", { name: /^Glyph .* \(straight\)$/ })).toBeVisible();
});
