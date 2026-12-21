// Wiring tests for the specimen section (issue #59, proof tooling: judged by the image plus these minimal tests).
import test from "node:test";
import assert from "node:assert/strict";
import { renderSpecimen, specimenText, type SpecimenInput } from "./specimen.ts";

const input: SpecimenInput = {
  family: "Test Family", file: "test.ttf",
  axes: [{ tag: "wght", name: "Weight", min: 400, default: 400, max: 700 }, { tag: "wdth", name: "Width", min: 75, default: 100, max: 100 }],
  codepoints: [0x20, 0x48, 0x69, 0x6c, 0x31, 0x26, 0x3c],
};

test("one slider per axis with the Font's min, max and default, plus a size slider", () => {
  const html = renderSpecimen(input);
  const sliders = [...html.matchAll(/<input type="range" data-axis="(\w+)" min="([\d.]+)" max="([\d.]+)" step="any" value="([\d.]+)"/g)].map((m) => m.slice(1, 5));
  assert.deepEqual(sliders, [["wght", "400", "700", "400"], ["wdth", "75", "100", "100"]]);
  assert.match(html, /id="specimen-size"/);
  assert.match(html, /fontVariationSettings/);
});

test("@font-face has a relative url and the axis ranges", () => {
  const html = renderSpecimen(input);
  assert.match(html, /src:url\("test\.ttf"\)/);
  assert.match(html, /font-weight:400 700/);
  assert.match(html, /font-stretch:75% 100%/);
  assert.ok(!/https?:/.test(html), "no network");
  assert.ok(!/font-weight/.test(renderSpecimen({ ...input, axes: [] })), "no ranges without the axes");
});

test("default text only uses characters the Font has, and escapes markup", () => {
  const t = specimenText(input.codepoints);
  const allowed = new Set(input.codepoints.map((c) => String.fromCodePoint(c)).concat(["\n"]));
  for (const ch of t) assert.ok(allowed.has(ch), `unexpected ${JSON.stringify(ch)}`);
  assert.ok(t.startsWith("Hil1&<"), t);
  assert.ok(t.includes("Hill"), "a word line is built when its letters exist");
  assert.ok(renderSpecimen(input).includes("&amp;&lt;"));
  assert.equal(specimenText([0x41, 0x42]), "AB", "no word line when no word can be spelled");
});

test("output is deterministic", () => { assert.equal(renderSpecimen(input), renderSpecimen(structuredClone(input))); });
