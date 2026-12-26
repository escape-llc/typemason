import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers.ts";
import { goto, layers } from "./util.ts";

// Contract: issue #122 "edit screen gets the view page's guides and visibility controls". Real browser, real mouse.
test.beforeEach(async ({ page }) => { await openEditor(page); });

const canvas = (page: Page) => page.getByTestId("edit-canvas").locator("svg[role=img]");
const sw = (page: Page, name: string) => page.getByRole("switch", { name, exact: true });
const editLayers = (page: Page) => canvas(page).locator("g[data-layer]").evaluateAll((e) => e.map((x) => x.getAttribute("data-layer")!).sort());
const knot = (page: Page, n: number) => page.getByTestId(`edit-knot-body-${n}`);
const legend = (page: Page) => page.getByTestId("guide-legend");

test("the editor has a Layers section (open) with Outline, Skeleton, Labels, Ports, Guides and Diagnostics, but no Knots or Handles", async ({ page }) => {
  const layersSection = page.getByTestId("edit-layers");
  await expect(page.getByRole("button", { name: /^Layers/ })).toHaveAttribute("aria-expanded", "true");
  for (const n of ["Outline", "Skeleton", "Labels", "Ports", "Guides", "Diagnostics"]) await expect(layersSection.getByRole("switch", { name: n, exact: true })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Knots", exact: true })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: "Handles", exact: true })).toHaveCount(0);
});

test("defaults match the view page: guides, outline, skeleton, labels, diagnostics on; ports off", async ({ page }) => {
  for (const n of ["Outline", "Skeleton", "Labels", "Guides", "Diagnostics"]) await expect(sw(page, n)).toBeChecked();
  await expect(sw(page, "Ports")).not.toBeChecked();
  expect(await editLayers(page)).toEqual(expect.arrayContaining(["guides", "outline", "skeleton"]));
  expect(await editLayers(page)).not.toContain("ports");
});

test("Outline and Skeleton switches remove and restore their groups; the knots stay", async ({ page }) => {
  for (const [name, layer] of [["Outline", "outline"], ["Skeleton", "skeleton"]] as const) {
    await sw(page, name).click();
    expect(await editLayers(page)).not.toContain(layer);
    await expect(knot(page, 0)).toBeVisible();
    await sw(page, name).click();
    expect(await editLayers(page)).toContain(layer);
  }
});

test("Labels shows the knot names and the switch hides them", async ({ page }) => {
  await expect(page.getByTestId("label-body-0")).toBeVisible();
  await sw(page, "Labels").click();
  await expect(page.getByTestId("label-body-0")).toHaveCount(0);
  await sw(page, "Labels").click();
  await expect(page.getByTestId("label-body-0")).toBeVisible();
});

test("Ports adds the dashed port circles and, with Labels on, their labels", async ({ page }) => {
  await sw(page, "Ports").click();
  expect(await editLayers(page)).toContain("ports");
  await expect(canvas(page).locator("g[data-layer=ports] circle").first()).toBeVisible();
  await expect(page.locator("[data-testid^=label-port-body-]").first()).toBeVisible();
  await sw(page, "Labels").click();
  await expect(page.locator("[data-testid^=label-port-body-]")).toHaveCount(0);
});

test("Guides draws the eight guides with the legend underneath; the switch removes both", async ({ page }) => {
  const names = await canvas(page).locator("g[data-layer=guides] [data-guide]").evaluateAll((e) => e.map((x) => x.getAttribute("data-guide")));
  expect(names).toEqual(expect.arrayContaining(["baseline", "left", "advance", "right", "xheight", "cap", "ascender", "descender"]));
  await expect(legend(page).locator("[data-guide-swatch]")).toHaveCount(8);
  await sw(page, "Guides").click();
  expect(await editLayers(page)).not.toContain("guides");
  await expect(legend(page)).toHaveCount(0);
});

test("each legend swatch has the colour of its guide line, and all eight differ", async ({ page }) => {
  const sws = legend(page).locator("[data-guide-swatch]");
  const ids = await sws.evaluateAll((e) => e.map((x) => x.getAttribute("data-guide-swatch")!));
  const colours: string[] = [];
  for (const id of ids) {
    const c = (await page.locator(`[data-guide-swatch="${id}"]`).getAttribute("data-color"))!;
    colours.push(c);
    await expect(canvas(page).locator(`g[data-layer=guides] line[data-guide="${id}"]`)).toHaveAttribute("stroke", c);
  }
  expect(new Set(colours).size).toBe(8);
});

test("the guides are the same as on the view page (same guide ids and colours)", async ({ page }) => {
  const read = (p: Page, svg: string) => p.locator(`${svg} g[data-layer=guides] line[data-guide]`).evaluateAll((e) => e.map((x) => `${x.getAttribute("data-guide")}=${x.getAttribute("stroke")}`).sort());
  const inEditor = await read(page, "[data-testid=edit-canvas] svg[role=img]");
  await page.getByRole("button", { name: "Back to glyph" }).click();
  await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
  expect(await read(page, "svg[role=img]")).toEqual(inEditor);
});

test("the Parts section lists body with a swatch that matches the part's colour on the canvas", async ({ page }) => {
  await expect(page.getByRole("button", { name: /^Parts/ })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("part-row-body")).toBeVisible();
  const colour = await page.getByTestId("part-swatch-body").getAttribute("data-color");
  await expect(canvas(page).locator("path[data-part=body]").last()).toHaveAttribute("stroke", colour!);
  await expect(knot(page, 0)).toHaveAttribute("fill", colour!);
});

test("unchecking Show body removes its outline, skeleton, knots and labels; checking restores them", async ({ page }) => {
  const box = page.getByRole("checkbox", { name: "Show body" });
  await box.click();
  await expect(canvas(page).locator("path[data-part=body]")).toHaveCount(0);
  await expect(page.locator("[data-testid^=edit-knot-body-]")).toHaveCount(0);
  await expect(page.getByTestId("label-body-0")).toHaveCount(0);
  await box.click();
  await expect(canvas(page).locator("path[data-part=body]")).toHaveCount(2);
  await expect(page.locator("[data-testid^=edit-knot-body-]")).toHaveCount(5);
});

test("hiding the part with the active knot clears it; showing again leaves it inactive", async ({ page }) => {
  await knot(page, 1).click();
  await expect(knot(page, 1)).toHaveAttribute("data-active", "true");
  await page.getByRole("checkbox", { name: "Show body" }).click();
  await expect(page.getByTestId("edit-panel")).toContainText("Select a knot to edit its handles.");
  await expect(page.getByTestId("edit-handle-out")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Show body" }).click();
  await expect(knot(page, 1)).toHaveAttribute("data-active", "false");
});

test("changing layers and part visibility never dirties the document or enables Undo", async ({ page }) => {
  for (const n of ["Outline", "Skeleton", "Labels", "Ports", "Guides"]) await sw(page, n).click();
  await page.getByRole("checkbox", { name: "Show body" }).click();
  await expect(page.getByTestId("edit-status")).toHaveText("Saved");
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});

test("part visibility is per session: it is not kept after leaving and coming back", async ({ page }) => {
  await page.getByRole("checkbox", { name: "Show body" }).click();
  await page.getByRole("button", { name: "Back to glyph" }).click();
  await expect(page.getByRole("checkbox", { name: "Show body" })).toBeChecked();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Show body" })).toBeChecked();
  await expect(page.locator("[data-testid^=edit-knot-body-]")).toHaveCount(5);
});

test("the knot readout panel still sits above the Layers and Parts sections", async ({ page }) => {
  await knot(page, 0).click();
  const panel = (await page.getByTestId("edit-panel-knot").boundingBox())!;
  const lay = (await page.getByTestId("edit-layers").boundingBox())!;
  expect(panel.y).toBeLessThan(lay.y);
});

test.describe("shared with the view page", () => {
  test("toggling Guides in the editor is still set on the view page after Back to glyph", async ({ page }) => {
    await sw(page, "Guides").click();
    await page.getByRole("button", { name: "Back to glyph" }).click();
    await expect(page.getByRole("heading", { name: "Glyph C (arcs)" })).toBeVisible();
    await expect(sw(page, "Guides")).not.toBeChecked();
    expect(await layers(page)).not.toContain("guides");
  });

  test("toggling Skeleton and Ports in the editor shows up on the view page", async ({ page }) => {
    await sw(page, "Skeleton").click();
    await sw(page, "Ports").click();
    await page.getByRole("button", { name: "Back to glyph" }).click();
    await expect(sw(page, "Skeleton")).not.toBeChecked();
    await expect(sw(page, "Ports")).toBeChecked();
    const l = await layers(page);
    expect(l).not.toContain("skeleton");
    expect(l).toContain("ports");
  });

  test("the reverse: a layer set on the view page is set when the editor opens", async ({ page }) => {
    await page.getByRole("button", { name: "Back to glyph" }).click();
    await sw(page, "Outline").click();
    await sw(page, "Ports").click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(sw(page, "Outline")).not.toBeChecked();
    await expect(sw(page, "Ports")).toBeChecked();
    const l = await editLayers(page);
    expect(l).not.toContain("outline");
    expect(l).toContain("ports");
  });

  test("view-only layers (Knots off, Handles on) are untouched by an editor toggle, and the editor still draws every knot", async ({ page }) => {
    await page.getByRole("button", { name: "Back to glyph" }).click();
    await sw(page, "Knots").click();
    await sw(page, "Handles").click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.locator("[data-testid^=edit-knot-body-]")).toHaveCount(5);
    await sw(page, "Guides").click();
    await page.getByRole("button", { name: "Back to glyph" }).click();
    await expect(sw(page, "Knots")).not.toBeChecked();
    await expect(sw(page, "Handles")).toBeChecked();
    await expect(sw(page, "Guides")).not.toBeChecked();
  });

  test("the settings survive a reload of the page", async ({ page }) => {
    await sw(page, "Guides").click();
    await page.reload();
    await goto(page, "Unicode");
    await page.getByRole("button", { name: "C U+0043 built" }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(sw(page, "Guides")).not.toBeChecked();
  });

  test("the layer sections collapse and expand in the editor", async ({ page }) => {
    for (const s of ["Layers", "Parts"]) {
      const h = page.getByRole("button", { name: new RegExp(`^${s}`) });
      await h.click();
      await expect(h).toHaveAttribute("aria-expanded", "false");
      await h.click();
      await expect(h).toHaveAttribute("aria-expanded", "true");
    }
  });
});
