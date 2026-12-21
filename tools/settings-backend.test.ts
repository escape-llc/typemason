import test from "node:test";
import assert from "node:assert/strict";
import { backendCommand } from "./settings-backend.ts";
import { defaultSettings, type Settings } from "../src/core/settings.ts";

test("fontc: command, designspace, --output-file", () => {
  assert.deepEqual(backendCommand(defaultSettings, undefined, "b/f.designspace", "b/f.ttf"),
    ["uvx", "--python", "3.12", "fontc", "b/f.designspace", "--output-file", "b/f.ttf"]);
});

test("fontmake: -m designspace, variable output, output goes to the exact file asked for", () => {
  assert.deepEqual(backendCommand(defaultSettings, "fontmake", "b/f.designspace", "b/out/f.ttf"),
    ["uvx", "--python", "3.12", "fontmake", "-m", "b/f.designspace", "-o", "variable", "--output-path", "b/out/f.ttf"]);
});

test("args go after the command, before the files", () => {
  const s: Settings = { ...defaultSettings, backends: { x: { kind: "fontc", command: ["fc"], args: ["-v"], output: "variable" } }, defaultBackend: "x" };
  assert.deepEqual(backendCommand(s, undefined, "d", "o"), ["fc", "-v", "d", "--output-file", "o"]);
});

test("kind none and unknown names are errors naming the back-end", () => {
  const s: Settings = { ...defaultSettings, backends: { off: { kind: "none", command: ["x"], output: "variable" } }, defaultBackend: "off" };
  assert.throws(() => backendCommand(s, undefined, "d", "o"), /"off".*none/);
  assert.throws(() => backendCommand(defaultSettings, "nope", "d", "o"), /"nope"/);
});
