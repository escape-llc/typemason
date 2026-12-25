import { expect, test } from "@playwright/test";
import { dragBy, layers, openGlyph } from "./util.ts";

// Contracts: issue #96 (glyph view, layers, guides, parts, knots), #94.
test.beforeEach(async ({ page }) => { await openGlyph(page); });
const sw = (page: import("@playwright/test").Page, name: string) => page.getByRole("switch", { name, exact: true });
const section = (page: import("@playwright/test").Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name}`) });

test("the default layers are Outline, Skeleton, Knots, Labels, Guides and Diagnostics; Handles and Ports are off", async ({ page }) => {
  for (const n of ["Outline", "Skeleton", "Knots", "Labels", "Guides", "Diagnostics"]) await expect(sw(page, n)).toBeChecked();
  for (const n of ["Handles", "Ports"]) await expect(sw(page, n)).not.toBeChecked();
  expect((await layers(page)).sort()).toEqual(["guides", "knots", "labels", "outline", "skeleton"]);
});

for (const [name, layer] of [["Outline", "outline"], ["Skeleton", "skeleton"], ["Knots", "knots"], ["Labels", "labels"], ["Guides", "guides"]] as const) {
  test(`the ${name} switch removes and restores the ${layer} layer`, async ({ page }) => {
    await sw(page, name).click();
    await expect(sw(page, name)).not.toBeChecked();
    expect(await layers(page)).not.toContain(layer);
    await sw(page, name).click();
    expect(await layers(page)).toContain(layer);
  });
}

for (const [name, layer] of [["Handles", "handles"], ["Ports", "ports"]] as const) {
  test(`the ${name} switch adds and removes the ${layer} layer`, async ({ page }) => {
    await sw(page, name).click();
    await expect(sw(page, name)).toBeChecked();
    expect(await layers(page)).toContain(layer);
    await sw(page, name).click();
    expect(await layers(page)).not.toContain(layer);
  });
}

test("the Diagnostics switch toggles (this glyph has nothing to draw, so only the switch changes)", async ({ page }) => {
  await sw(page, "Diagnostics").click();
  await expect(sw(page, "Diagnostics")).not.toBeChecked();
  await sw(page, "Diagnostics").click();
  await expect(sw(page, "Diagnostics")).toBeChecked();
});

test("with Ports on, port labels are added to the drawing", async ({ page }) => {
  const labels = page.locator("svg[role=img] g[data-layer=labels] > *");
  const before = await labels.count();
  await sw(page, "Ports").click();
  expect(await labels.count()).toBeGreaterThan(before);
});

test("the guide legend names the eight guides, each with a swatch of a different colour", async ({ page }) => {
  const legend = page.getByTestId("guide-legend");
  for (const n of ["Baseline", "Left edge", "Advance", "Right edge", "x-height", "Cap height", "Ascender", "Descender"]) await expect(legend.getByText(n, { exact: true })).toBeVisible();
  const swatches = legend.locator("[data-guide-swatch]");
  await expect(swatches).toHaveCount(8);
  const colours = await swatches.evaluateAll((e) => e.map((x) => getComputedStyle(x).backgroundColor));
  expect(new Set(colours).size).toBe(8);
});

test("each legend swatch has the colour of its guide line in the drawing", async ({ page }) => {
  const sw = page.getByTestId("guide-legend").locator("[data-guide-swatch]");
  const keys = await sw.evaluateAll((e) => e.map((x) => x.getAttribute("data-guide-swatch")!));
  for (const k of keys) {
    const swatchColour = await page.locator(`[data-guide-swatch="${k}"]`).getAttribute("data-color");
    const line = page.locator(`svg[role=img] g[data-layer=guides] line[data-guide="${k}"]`);
    await expect(line).toHaveAttribute("stroke", swatchColour!);
  }
});

test("the drawing has the metric guides, including x-height, cap height, ascender and descender", async ({ page }) => {
  const names = await page.locator("svg[role=img] g[data-layer=guides] [data-guide]").evaluateAll((e) => e.map((x) => x.getAttribute("data-guide")));
  expect(names).toEqual(expect.arrayContaining(["baseline", "xheight", "cap", "ascender", "descender", "left", "right", "advance"]));
});

test("the parts list shows body with a swatch of the colour used in the drawing", async ({ page }) => {
  await expect(page.getByTestId("part-row-body")).toContainText("body: spline");
  const swatch = await page.getByTestId("part-swatch-body").getAttribute("data-color");
  await expect(page.locator("svg[role=img] path[data-part=body]").last()).toHaveAttribute("stroke", swatch!);
});

test("unchecking Show body hides the part's outline, skeleton, knots and labels; checking shows them again", async ({ page }) => {
  const box = page.getByRole("checkbox", { name: "Show body" });
  await box.click();
  await expect(box).not.toBeChecked();
  await expect(page.locator("svg[role=img] path[data-part=body]")).toHaveCount(0);
  await expect(page.getByTestId("knot-body-0")).toHaveCount(0);
  await box.click();
  await expect(page.locator("svg[role=img] path[data-part=body]")).toHaveCount(2);
  await expect(page.getByTestId("knot-body-0")).toBeVisible();
});

test("Select body highlights the part (the selection is reflected on the button or the part)", async ({ page }) => {
  const before = await page.locator("svg[role=img]").innerHTML();
  await page.getByRole("button", { name: "Select body" }).click();
  const after = await page.locator("svg[role=img]").innerHTML();
  const flag = await page.locator("[aria-pressed=true],[data-selected=true],[aria-current=true]").count();
  expect(after !== before || flag > 0).toBe(true);
});

test("the Master group switches the drawing between the four masters", async ({ page }) => {
  for (const m of ["bold", "condensed", "bold-condensed", "regular"]) {
    await page.getByRole("radio", { name: m, exact: true }).click();
    await expect(page.getByRole("img", { name: `C ${m}` })).toBeVisible();
  }
});

test("layer settings survive a master switch", async ({ page }) => {
  await sw(page, "Handles").click();
  await page.getByRole("radio", { name: "bold", exact: true }).click();
  await expect(sw(page, "Handles")).toBeChecked();
  expect(await layers(page)).toContain("handles");
});

for (const s of ["Layers", "Parts", "Details", "Diagnostics"]) {
  test(`the ${s} section collapses and expands`, async ({ page }) => {
    const h = section(page, s);
    await expect(h).toHaveAttribute("aria-expanded", "true");
    await h.click();
    await expect(h).toHaveAttribute("aria-expanded", "false");
    await h.click();
    await expect(h).toHaveAttribute("aria-expanded", "true");
  });
}

test("collapsing Layers hides its switches", async ({ page }) => {
  await section(page, "Layers").click();
  await expect(sw(page, "Outline")).toBeHidden();
});

test("the drawing keeps a fixed size (the svg area has a minimum height) while sections collapse", async ({ page }) => {
  const svg = page.getByRole("img", { name: "C regular" });
  const before = (await svg.boundingBox())!;
  expect(before.height).toBeGreaterThan(200);
  await section(page, "Layers").click();
  await section(page, "Details").click();
  const after = (await svg.boundingBox())!;
  expect(Math.abs(after.height - before.height)).toBeLessThan(2);
});

test("Details lists the knots, their lock reasons and the ports", async ({ page }) => {
  await expect(page.getByTestId("detail-knot-body-0")).toContainText("knot head");
  await expect(page.getByTestId("detail-lock-body-1")).toContainText("Not draggable");
  await expect(page.getByTestId("details")).toContainText("port start");
});

test("a real mouse drag of the free head knot moves it (its Details line changes)", async ({ page }) => {
  const line = page.getByTestId("detail-knot-body-0");
  const before = await line.textContent();
  await dragBy(page, page.getByTestId("knot-body-0"), -25, 18);
  await expect(line).not.toHaveText(before!);
});

test("a locked knot cannot be dragged: its position does not change and its lock reason stays shown", async ({ page }) => {
  const line = page.getByTestId("detail-knot-body-1");
  const before = await line.textContent();
  await expect(page.getByTestId("knot-body-1")).toHaveAttribute("data-locked", "true");
  await dragBy(page, page.getByTestId("knot-body-1"), 30, 10);
  await expect(line).toHaveText(before!);
  await expect(page.getByTestId("detail-lock-body-1")).toContainText("Not draggable");
});

test("the Edit button on the glyph page opens the editor", async ({ page }) => {
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByTestId("edit-canvas")).toBeVisible();
});
