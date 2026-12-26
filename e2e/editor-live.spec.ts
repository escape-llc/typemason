import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "./helpers.ts";
import { centre, openGlyph } from "./util.ts";

// Contract: issue #122 "Bug (owner report): in the editor, dragging selects all the label text ...; the schematic must update in real time".
const skeleton = (page: Page) => page.locator("[data-testid=edit-canvas] svg[role=img] path[data-part=body][fill=none]").first().getAttribute("d");
const outline = (page: Page) => page.locator("[data-testid=edit-canvas] svg[role=img] path[data-part=body]:not([fill=none])").first().getAttribute("d");
const panel = async (page: Page) => (await page.getByTestId("edit-panel-knot").innerText()).replace(/\s+/g, " ");
const selection = (page: Page) => page.evaluate(() => window.getSelection()!.toString());

test.describe("live preview", () => {
  test.beforeEach(async ({ page }) => {
    await openEditor(page);
    await page.getByTestId("edit-knot-body-0").click();
  });

  test("the skeleton and outline change while the mouse button is still down, on every move", async ({ page }) => {
    const sk0 = await skeleton(page), ol0 = await outline(page);
    const c = await centre(page.getByTestId("edit-handle-out"));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    expect(await skeleton(page)).toBe(sk0); // pressing alone changes nothing
    await page.mouse.move(c.x + 25, c.y + 60, { steps: 4 });
    const sk1 = await skeleton(page), ol1 = await outline(page);
    expect(sk1).not.toBe(sk0);
    expect(ol1).not.toBe(ol0);
    await page.mouse.move(c.x - 40, c.y + 110, { steps: 4 });
    expect(await skeleton(page)).not.toBe(sk1);
    expect(await outline(page)).not.toBe(ol1);
    await page.mouse.up();
  });

  test("the handle dot follows the snapped result, and the panel shows live dir and tension while dragging", async ({ page }) => {
    const before = await panel(page);
    const h = page.getByTestId("edit-handle-out");
    const c = await centre(h);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 60, c.y + 60, { steps: 5 });
    const during = await panel(page);
    expect(during).not.toBe(before);
    const dir = Number(/dir (-?[\d.]+)/.exec(during)![1]);
    expect(dir % 15).toBe(0); // snapped to the default 15 degree step
    const tension = Number(/tension ([\d.]+)/.exec(during)![1]);
    expect(Math.round(tension * 1000) % 50).toBe(0); // multiples of 0.05
    await page.mouse.up();
    expect(await panel(page)).toBe(during);
  });

  test("nothing is recorded until the button is released", async ({ page }) => {
    const c = await centre(page.getByTestId("edit-handle-out"));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 30, c.y + 80, { steps: 5 });
    await expect(page.getByTestId("edit-status")).toHaveText("Saved");
    await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await page.mouse.up();
    await expect(page.getByTestId("edit-status")).toHaveText("Unsaved changes");
  });

  test("releasing commits what was shown: the drawing does not jump, and one Undo restores the original", async ({ page }) => {
    const sk0 = await skeleton(page);
    const c = await centre(page.getByTestId("edit-handle-out"));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 20, c.y + 50, { steps: 3 });
    await page.mouse.move(c.x - 30, c.y + 90, { steps: 3 });
    const last = await skeleton(page);
    await page.mouse.up();
    expect(await skeleton(page)).toBe(last);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    expect(await skeleton(page)).toBe(sk0);
    await expect(page.getByTestId("edit-status")).toHaveText("Saved");
    await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  });

  // The head knot is dir 118, which is not on the 15 degree grid, so returning to the start point still snaps to 120: the preview is a function of the pointer position, not of history.
  test("the preview depends only on the pointer position: returning to an earlier point gives the same drawing", async ({ page }) => {
    const c = await centre(page.getByTestId("edit-handle-out"));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 30, c.y + 60, { steps: 4 });
    const at1 = await skeleton(page);
    await page.mouse.move(c.x - 60, c.y + 120, { steps: 4 });
    expect(await skeleton(page)).not.toBe(at1);
    await page.mouse.move(c.x + 30, c.y + 60, { steps: 4 });
    expect(await skeleton(page)).toBe(at1);
    await page.mouse.up();
  });
});

test.describe("no text selection", () => {
  test("the edit canvas is user-select: none", async ({ page }) => {
    await openEditor(page);
    const v = await page.getByTestId("edit-canvas").evaluate((e) => getComputedStyle(e).userSelect);
    expect(v).toBe("none");
    expect(await page.locator("[data-testid=edit-canvas] svg[role=img]").evaluate((e) => getComputedStyle(e).userSelect)).toBe("none");
  });

  test("a press-drag over the edit canvas, over the labels, leaves no selection", async ({ page }) => {
    await openEditor(page);
    const box = (await page.getByTestId("edit-canvas").boundingBox())!;
    await page.mouse.move(box.x + 6, box.y + 6);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 6, box.y + box.height - 6, { steps: 12 });
    expect(await selection(page)).toBe("");
    await page.mouse.up();
    expect(await selection(page)).toBe("");
  });

  test("a double click on a label and a triple click in the canvas select nothing", async ({ page }) => {
    await openEditor(page);
    const lb = (await page.locator("[data-testid=edit-canvas] svg text").first().boundingBox())!;
    await page.mouse.dblclick(lb.x + lb.width / 2, lb.y + lb.height / 2);
    expect(await selection(page)).toBe("");
    const box = (await page.getByTestId("edit-canvas").boundingBox())!;
    await page.mouse.click(box.x + 8, box.y + 8, { clickCount: 3 });
    expect(await selection(page)).toBe("");
  });

  test("a handle drag leaves no selection either", async ({ page }) => {
    await openEditor(page);
    await page.getByTestId("edit-knot-body-0").click();
    const c = await centre(page.getByTestId("edit-handle-out"));
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x - 200, c.y + 150, { steps: 8 });
    expect(await selection(page)).toBe("");
    await page.mouse.up();
    expect(await selection(page)).toBe("");
  });

  test("the glyph page drawing area is user-select: none and a press-drag over it leaves no selection", async ({ page }) => {
    await openGlyph(page);
    const area = page.getByTestId("drawing-area");
    expect(await area.evaluate((e) => getComputedStyle(e).userSelect)).toBe("none");
    const box = (await area.boundingBox())!;
    await page.mouse.move(box.x + 6, box.y + 6);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 6, box.y + box.height - 6, { steps: 12 });
    expect(await selection(page)).toBe("");
    await page.mouse.up();
    expect(await selection(page)).toBe("");
  });
});
