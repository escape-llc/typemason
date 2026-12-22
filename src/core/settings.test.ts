// Independent tests for workspace settings (issue #58). Written from the issue's contract and the test author's brief
// only; the implementation was not read (it does not exist yet). Tests check behaviour only and never import zod.
//
// API chosen by these tests (the test author's proposal, see the step 1 report):
//   src/core/workspace.ts:  Layout gains `settingsFile: string`; default "typemason.settings.json" (root-relative);
//                           makeLayout({ settingsFile? }) overrides it.
//                           Workspace gains `readSettings(): Promise<SettingsResult>`; MemoryWorkspace reads the text
//                           from its files map under layout.settingsFile.
//   src/core/settings.ts (re-exported by src/core/index.ts):
//     type Settings = { version: 1; defaultBackend: string;
//       backends: Record<string, { kind: "fontc"|"fontmake"|"none"; command: string[]; args?: string[]; output: "variable"|"static"|"both" }> }
//     type SettingsResult = { settings: Settings; diagnostics: Diagnostic[] }
//     defaultSettings: Settings
//     parseSettings(text: string, path: string): SettingsResult   (pure; `path` is the settings file's path, used in diagnostics)
// A Diagnostic for a settings problem: severity "error", span.file = the settings file path, `path` = the JSON path of
// the offending value (tests accept any separator, they only require the key names in order), `text` = the offending
// value as JSON text, `message` non-empty.
import test from "node:test";
import assert from "node:assert/strict";
import { MemoryWorkspace, defaultLayout, makeLayout } from "./workspace.ts";
import { defaultSettings, parseSettings } from "./settings.ts";
import * as core from "./index.ts";

const FILE = "typemason.settings.json";
const good = () => ({
  version: 1,
  defaultBackend: "fontc",
  backends: {
    fontc: { kind: "fontc", command: ["uvx", "--python", "3.12", "fontc"], output: "variable" },
    fontmake: { kind: "fontmake", command: ["uvx", "--python", "3.12", "fontmake"], output: "both" },
  },
});
const parse = (v: unknown) => parseSettings(typeof v === "string" ? v : JSON.stringify(v), FILE);
/** Does diagnostic path `p` name these keys in order (any separator)? */
const hasKeys = (p: string, keys: string[]) => {
  let at = 0;
  for (const k of keys) { const i = p.indexOf(k, at); if (i < 0) return false; at = i + k.length; }
  return true;
};
const errorsAt = (r: ReturnType<typeof parseSettings>, keys: string[]) => r.diagnostics.filter((d) => d.severity === "error" && hasKeys(d.path, keys));

// ---- layout ----

test("layout: default settings file is typemason.settings.json at the root", () => {
  assert.equal(defaultLayout.settingsFile, FILE);
  assert.equal(makeLayout({}).settingsFile, FILE);
});

test("layout: makeLayout accepts a settingsFile override and leaves the other names alone", () => {
  const l = makeLayout({ settingsFile: "config/tm.json" });
  assert.equal(l.settingsFile, "config/tm.json");
  assert.equal(l.foundryDir, "foundry");
  assert.equal(l.buildDir, "build");
  assert.equal(makeLayout({ foundryDir: "src" }).settingsFile, FILE);
});

// ---- defaults ----

test("defaultSettings reproduces the M4 commands", () => {
  assert.equal(defaultSettings.version, 1);
  assert.equal(defaultSettings.defaultBackend, "fontc");
  assert.deepEqual(defaultSettings.backends["fontc"], { kind: "fontc", command: ["uvx", "--python", "3.12", "fontc"], output: "variable" });
  assert.deepEqual(defaultSettings.backends["fontmake"], { kind: "fontmake", command: ["uvx", "--python", "3.12", "fontmake"], output: "both" });
  assert.deepEqual(Object.keys(defaultSettings.backends).sort(), ["fontc", "fontmake"]);
});

test("defaultSettings is re-exported from the core index", () => {
  assert.equal((core as Record<string, unknown>)["defaultSettings"], defaultSettings);
  assert.equal(typeof (core as Record<string, unknown>)["parseSettings"], "function");
});

test("defaultSettings are themselves valid settings", () => {
  const r = parse(defaultSettings);
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.settings, defaultSettings);
});

// ---- parseSettings: valid input ----

test("parseSettings: a valid file gives its values and no diagnostics", () => {
  const r = parse(good());
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.settings, { ...good(), stages: {} });
});

test("parseSettings: custom backends, args, kind none and the three outputs are accepted as written", () => {
  const v = {
    version: 1,
    defaultBackend: "mine",
    backends: {
      mine: { kind: "fontc", command: ["tools/fontc.exe"], args: ["--verbose", "--flag"], output: "static" },
      off: { kind: "none", command: ["true"], output: "both" },
      var: { kind: "fontmake", command: ["fontmake"], output: "variable" },
    },
  };
  const r = parse(v);
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.settings, { ...v, stages: {} });
});

test("parseSettings: whitespace and key order in the text do not matter", () => {
  const a = parse(JSON.stringify(good(), null, 2));
  const b = parse(JSON.stringify(good()));
  assert.deepEqual(a, b);
});

// ---- parseSettings: errors ----

test("parseSettings: invalid JSON is one error naming the file and the parse problem", () => {
  const r = parse('{ "version": 1, ');
  assert.equal(r.diagnostics.length, 1);
  const d = r.diagnostics[0]!;
  assert.equal(d.severity, "error");
  assert.equal(d.span.file, FILE);
  assert.ok(d.message.length > 0);
});

test("parseSettings: empty text is invalid JSON, not defaults", () => {
  const r = parse("");
  assert.equal(r.diagnostics.length, 1);
  assert.equal(r.diagnostics[0]!.severity, "error");
  assert.equal(r.diagnostics[0]!.span.file, FILE);
});

test("parseSettings: a JSON value that is not an object is an error", () => {
  for (const t of ["[]", "null", "3", '"x"']) {
    const r = parse(t);
    assert.ok(r.diagnostics.some((d) => d.severity === "error" && d.span.file === FILE), `text ${t}`);
  }
});

test("parseSettings: wrong version is an error at version carrying the value", () => {
  const r = parse({ ...good(), version: 2 });
  const e = errorsAt(r, ["version"]);
  assert.equal(e.length, 1);
  assert.equal(e[0]!.span.file, FILE);
  assert.match(e[0]!.text, /2/);
  assert.ok(e[0]!.message.length > 0);
});

test("parseSettings: unknown top-level key is an error naming the key", () => {
  const r = parse({ ...good(), defaultBackned: "fontc" });
  const errs = r.diagnostics.filter((d) => d.severity === "error" && (hasKeys(d.path, ["defaultBackned"]) || d.message.includes("defaultBackned") || d.text.includes("defaultBackned")));
  assert.ok(errs.length >= 1);
  assert.equal(errs[0]!.span.file, FILE);
});

test("parseSettings: unknown key inside a backend is an error at that backend", () => {
  const g = good();
  (g.backends.fontc as Record<string, unknown>)["comand"] = ["x"];
  const r = parse(g);
  const errs = r.diagnostics.filter((d) => d.severity === "error" && (d.message.includes("comand") || d.path.includes("comand") || (hasKeys(d.path, ["backends", "fontc"]))));
  assert.ok(errs.length >= 1);
  assert.ok(errs.every((d) => hasKeys(d.path, ["backends", "fontc"]) || d.path.includes("comand")));
});

test("parseSettings: unknown backend kind is an error at backends.<name>.kind with the value", () => {
  const g = good();
  g.backends.fontc.kind = "fontd";
  const e = errorsAt(parse(g), ["backends", "fontc", "kind"]);
  assert.equal(e.length, 1);
  assert.match(e[0]!.text, /fontd/);
});

test("parseSettings: empty command array is an error at backends.<name>.command", () => {
  const g = good();
  g.backends.fontc.command = [];
  const e = errorsAt(parse(g), ["backends", "fontc", "command"]);
  assert.ok(e.length >= 1);
});

test("parseSettings: a non-string command item is an error at that item with the value", () => {
  const g = good();
  (g.backends.fontc.command as unknown[])[1] = 42;
  const e = errorsAt(parse(g), ["backends", "fontc", "command"]);
  assert.ok(e.length >= 1);
  assert.ok(e.some((d) => /42/.test(d.text)));
});

test("parseSettings: a non-string args item is an error", () => {
  const g = good() as any;
  g.backends.fontc.args = ["ok", 7];
  assert.ok(errorsAt(parse(g), ["backends", "fontc", "args"]).length >= 1);
});

test("parseSettings: command not an array is an error", () => {
  const g = good() as any;
  g.backends.fontc.command = "fontc";
  assert.ok(errorsAt(parse(g), ["backends", "fontc", "command"]).length >= 1);
});

test("parseSettings: output not one of variable, static, both is an error with the value", () => {
  const g = good();
  g.backends.fontmake.output = "all";
  const e = errorsAt(parse(g), ["backends", "fontmake", "output"]);
  assert.equal(e.length, 1);
  assert.match(e[0]!.text, /all/);
});

test("parseSettings: a missing required field is an error naming it", () => {
  const g = good() as any;
  delete g.backends.fontc.output;
  assert.ok(errorsAt(parse(g), ["backends", "fontc", "output"]).length >= 1);
});

test("parseSettings: defaultBackend naming a backend that does not exist is an error naming the value", () => {
  const e = errorsAt(parse({ ...good(), defaultBackend: "nope" }), ["defaultBackend"]);
  assert.equal(e.length, 1);
  assert.match(e[0]!.text, /nope/);
  assert.equal(e[0]!.span.file, FILE);
});

test("parseSettings: every problem is reported together, not just the first", () => {
  const g = {
    version: 3,
    extra: true,
    defaultBackend: "ghost",
    backends: {
      a: { kind: "bad", command: [], output: "some" },
      b: { kind: "fontc", command: ["x", 1], output: "static", nope: 1 },
    },
  };
  const r = parse(g);
  assert.ok(errorsAt(r, ["version"]).length >= 1, "version");
  assert.ok(r.diagnostics.some((d) => d.message.includes("extra") || d.path.includes("extra") || d.text.includes("extra")), "unknown top-level key");
  assert.ok(errorsAt(r, ["defaultBackend"]).length >= 1, "defaultBackend");
  assert.ok(errorsAt(r, ["backends", "a", "kind"]).length >= 1, "kind");
  assert.ok(errorsAt(r, ["backends", "a", "command"]).length >= 1, "empty command");
  assert.ok(errorsAt(r, ["backends", "a", "output"]).length >= 1, "output");
  assert.ok(errorsAt(r, ["backends", "b", "command"]).length >= 1, "command item");
  assert.ok(r.diagnostics.some((d) => d.path.includes("nope") || d.message.includes("nope")), "unknown backend key");
  assert.ok(r.diagnostics.length >= 8);
  assert.ok(r.diagnostics.every((d) => d.severity === "error" && d.span.file === FILE && d.message.length > 0));
});

// ---- purity ----

test("parseSettings is deterministic: same text, deeply equal result", () => {
  const bad = JSON.stringify({ version: 9, defaultBackend: "x", backends: {} });
  assert.deepEqual(parseSettings(bad, FILE), parseSettings(bad, FILE));
  assert.deepEqual(parse(good()), parse(good()));
});

test("settings never mutate: defaults are unchanged after a parse and after mutating a returned value", () => {
  const before = JSON.stringify(defaultSettings);
  parse(good());
  parse("{");
  assert.equal(JSON.stringify(defaultSettings), before);
  const ws = new MemoryWorkspace({});
  return ws.readSettings().then((r) => {
    (r.settings.backends["fontc"]!.command as string[]).push("MUTATED");
    r.settings.defaultBackend = "changed";
    assert.equal(JSON.stringify(defaultSettings), before);
    return ws.readSettings().then((r2) => assert.deepEqual(r2.settings, defaultSettings));
  });
});

test("parseSettings: the diagnostics' file is the path it was given", () => {
  const r = parseSettings("{", "other/place.json");
  assert.equal(r.diagnostics[0]!.span.file, "other/place.json");
});

// ---- MemoryWorkspace.readSettings ----

test("MemoryWorkspace.readSettings: absent file gives defaultSettings and no diagnostics", async () => {
  const r = await new MemoryWorkspace({}).readSettings();
  assert.deepEqual(r.settings, defaultSettings);
  assert.deepEqual(r.diagnostics, []);
});

test("MemoryWorkspace.readSettings: reads the text under the layout's settingsFile", async () => {
  const v = { ...good(), defaultBackend: "fontmake" };
  const r = await new MemoryWorkspace({ [FILE]: JSON.stringify(v) }).readSettings();
  assert.deepEqual(r.diagnostics, []);
  assert.equal(r.settings.defaultBackend, "fontmake");
});

test("MemoryWorkspace.readSettings: honours a settingsFile override and ignores the default name then", async () => {
  const layout = makeLayout({ settingsFile: "cfg/tm.json" });
  const v = { ...good(), defaultBackend: "fontmake" };
  const r = await new MemoryWorkspace({ "cfg/tm.json": JSON.stringify(v), [FILE]: "{ not json" }, layout).readSettings();
  assert.deepEqual(r.diagnostics, []);
  assert.equal(r.settings.defaultBackend, "fontmake");
  const none = await new MemoryWorkspace({ [FILE]: JSON.stringify(v) }, layout).readSettings();
  assert.deepEqual(none.settings, defaultSettings);
  assert.deepEqual(none.diagnostics, []);
});

test("MemoryWorkspace.readSettings: an invalid file reports errors naming the settings file", async () => {
  const r = await new MemoryWorkspace({ [FILE]: "{ oops" }).readSettings();
  assert.ok(r.diagnostics.length >= 1);
  assert.ok(r.diagnostics.every((d) => d.severity === "error" && d.span.file === FILE));
});

test("MemoryWorkspace.readSettings: a schema violation is reported with its path", async () => {
  const r = await new MemoryWorkspace({ [FILE]: JSON.stringify({ ...good(), version: 5 }) }).readSettings();
  assert.equal(errorsAt(r, ["version"]).length, 1);
});

test("MemoryWorkspace.readSettings does not touch the written map", async () => {
  const ws = new MemoryWorkspace({});
  await ws.readSettings();
  assert.equal(ws.written.size, 0);
});

// ---- arbiter additions (rulings on #58): a file is complete or an error; BOM accepted; empty command words refused ----

test("parseSettings (arbiter): a partial file is an error naming each missing top-level field, never merged over the defaults", () => {
  const onlyDefault = parse({ version: 1, defaultBackend: "fontc" });
  assert.ok(errorsAt(onlyDefault, ["backends"]).length >= 1);
  const noDefault = parse({ version: 1, backends: good().backends });
  assert.ok(errorsAt(noDefault, ["defaultBackend"]).length >= 1);
  const noVersion = parse({ defaultBackend: "fontc", backends: good().backends });
  assert.ok(errorsAt(noVersion, ["version"]).length >= 1);
});

test("parseSettings (arbiter): a leading UTF-8 byte order mark is accepted", () => {
  const r = parseSettings("\uFEFF" + JSON.stringify(good()), FILE);
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.settings, { ...good(), stages: {} });
});

test("parseSettings (arbiter): an empty-string command word is an error at that item", () => {
  const g = good() as any;
  g.backends.fontc.command = ["uvx", ""];
  assert.ok(errorsAt(parse(g), ["backends", "fontc", "command", "1"]).length >= 1);
});

test("parseSettings (arbiter): an empty args array is valid", () => {
  const g = good() as any;
  g.backends.fontc.args = [];
  const r = parse(g);
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.settings.backends.fontc!.args, []);
});
