// Independent tests for NodeWorkspace.readSettings (issue #58). Written from the issue's contract and the test author's
// brief only; the implementation did not exist. See src/core/settings.test.ts for the API these tests assume:
//   NodeWorkspace(root, layout?).readSettings(): Promise<{ settings, diagnostics }>
//   the file is <root>/<layout.settingsFile>, default typemason.settings.json
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NodeWorkspace } from "./node-workspace.ts";
import { makeLayout } from "../src/core/workspace.ts";
import { defaultSettings } from "../src/core/settings.ts";

const FILE = "typemason.settings.json";
const tmp = () => mkdtempSync(join(tmpdir(), "wsset-"));
const cleanup = (...dirs: string[]) => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); };
const put = (root: string, rel: string, text: string) => { mkdirSync(join(root, rel, ".."), { recursive: true }); writeFileSync(join(root, rel), text); };
const valid = { version: 1, defaultBackend: "mine", backends: { mine: { kind: "fontc", command: ["bin/fontc"], args: ["-v"], output: "static" } } };

test("NodeWorkspace.readSettings: absent file gives defaultSettings and no diagnostics", async () => {
  const root = tmp();
  try {
    const r = await new NodeWorkspace(root).readSettings();
    assert.deepEqual(r.settings, defaultSettings);
    assert.deepEqual(r.diagnostics, []);
  } finally { cleanup(root); }
});

test("NodeWorkspace.readSettings: reads a real file at the workspace root", async () => {
  const root = tmp();
  try {
    put(root, FILE, JSON.stringify(valid, null, 2));
    const r = await new NodeWorkspace(root).readSettings();
    assert.deepEqual(r.diagnostics, []);
    assert.deepEqual(r.settings, { ...valid, stages: {} });
  } finally { cleanup(root); }
});

test("NodeWorkspace.readSettings: a file with a UTF-8 BOM is not an unexpected failure", async () => {
  const root = tmp();
  try {
    put(root, FILE, "\uFEFF" + JSON.stringify(valid));
    const r = await new NodeWorkspace(root).readSettings();
    // Either accepted or reported as an error naming the file; it must never throw.
    assert.ok(r.diagnostics.length === 0 || r.diagnostics.every((d) => d.span.file.includes(FILE)));
  } finally { cleanup(root); }
});

test("NodeWorkspace.readSettings: invalid JSON is an error naming the settings file", async () => {
  const root = tmp();
  try {
    put(root, FILE, '{ "version": 1,');
    const r = await new NodeWorkspace(root).readSettings();
    assert.equal(r.diagnostics.length, 1);
    const d = r.diagnostics[0]!;
    assert.equal(d.severity, "error");
    assert.ok(d.span.file.replaceAll("\\", "/").endsWith(FILE), d.span.file);
    assert.ok(d.message.length > 0);
  } finally { cleanup(root); }
});

test("NodeWorkspace.readSettings: an unknown key is an error naming the file and the key", async () => {
  const root = tmp();
  try {
    put(root, FILE, JSON.stringify({ ...valid, defaultBackned: "mine" }));
    const r = await new NodeWorkspace(root).readSettings();
    const errs = r.diagnostics.filter((d) => d.severity === "error");
    assert.ok(errs.length >= 1);
    assert.ok(errs.every((d) => d.span.file.replaceAll("\\", "/").endsWith(FILE)));
    assert.ok(errs.some((d) => (d.message + d.path + d.text).includes("defaultBackned")));
  } finally { cleanup(root); }
});

test("NodeWorkspace.readSettings: every problem in a real file is reported together", async () => {
  const root = tmp();
  try {
    put(root, FILE, JSON.stringify({ version: 2, defaultBackend: "ghost", backends: { a: { kind: "x", command: [], output: "y" } } }));
    const r = await new NodeWorkspace(root).readSettings();
    assert.ok(r.diagnostics.length >= 5, `got ${r.diagnostics.length}`);
  } finally { cleanup(root); }
});

test("NodeWorkspace.readSettings: honours a settingsFile override in a subfolder", async () => {
  const root = tmp();
  try {
    put(root, "cfg/tm.json", JSON.stringify(valid));
    put(root, FILE, "{ not json");
    const ws = new NodeWorkspace(root, makeLayout({ settingsFile: "cfg/tm.json" }));
    const r = await ws.readSettings();
    assert.deepEqual(r.diagnostics, []);
    assert.deepEqual(r.settings, { ...valid, stages: {} });
  } finally { cleanup(root); }
});

test("NodeWorkspace.readSettings: reading never writes or changes the file", async () => {
  const root = tmp();
  try {
    const text = JSON.stringify(valid);
    put(root, FILE, text);
    await new NodeWorkspace(root).readSettings();
    await new NodeWorkspace(root).readSettings();
    assert.equal(readFileSync(join(root, FILE), "utf8"), text);
  } finally { cleanup(root); }
});

test("NodeWorkspace.readSettings: same file, same result", async () => {
  const root = tmp();
  try {
    put(root, FILE, JSON.stringify({ ...valid, version: 9 }));
    const ws = new NodeWorkspace(root);
    assert.deepEqual(await ws.readSettings(), await ws.readSettings());
  } finally { cleanup(root); }
});
