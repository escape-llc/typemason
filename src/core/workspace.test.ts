// Independent tests for the pure part of the workspace manager (issue #47): the `Workspace` interface through
// `MemoryWorkspace`, and the layout. Written from the issue's contract and SPEC sections 1, 2 and 14 only; the
// implementation was not read (it does not exist yet). Expected values are hand-built below.
//
// API chosen by these tests (names are the test author's proposal, see the step 1 report):
//   src/core/workspace.ts exports
//     type Layout = { foundryDir: string; buildDir: string; proofDir(font: string): string }
//     defaultLayout: Layout                      foundryDir "foundry", buildDir "build", proofDir(f) "build/<f>/proof"
//     makeLayout({ foundryDir?, buildDir? }): Layout   proofDir is derived: `${buildDir}/${font}/proof`
//     interface Workspace { readonly layout: Layout; readDocuments(): Promise<SourceFile[]>;
//                           write(path: string, data: string | Uint8Array): Promise<void> }
//     class MemoryWorkspace implements Workspace {
//       constructor(files: Record<string, string>, layout?: Layout)   keys: path relative to the workspace root
//       readonly written: Map<string, string | Uint8Array>            every write, keyed by the path given
//     }
//   write() paths are relative to the workspace root (so `layout.proofDir(font) + "/x.svg"` works as given).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryWorkspace, defaultLayout, makeLayout, type Workspace } from "./workspace.ts";

const repo = fileURLToPath(new URL("../..", import.meta.url));

// A hand-built foundry, listed in scrambled order on purpose.
const files: Record<string, string> = {
  "foundry/glyphs/b.yaml": "kind: Glyph\n# b\n",
  "foundry/fonts/z.yaml": "kind: Font\n# z\n",
  "foundry/parts/stem.yml": "kind: Part\n# stem\n",
  "foundry/glyphs/a.yaml": "kind: Glyph\n# a\n",
  "foundry/glyphs/B.yaml": "kind: Glyph\n# B\n",
  "foundry/flavors/base.yaml": "kind: Flavor\n# base\n",
  "foundry/filters/skew.yaml": "kind: Filter\n# skew\n",
  "foundry/parts/cup.yaml": "kind: Part\n# cup\n",
};

test("layout: the default layout spells foundry and build in one place", () => {
  assert.equal(defaultLayout.foundryDir, "foundry");
  assert.equal(defaultLayout.buildDir, "build");
  assert.equal(defaultLayout.proofDir("first-slice"), "build/first-slice/proof");
});

test("layout: makeLayout derives the proof folder from the build folder", () => {
  const l = makeLayout({ foundryDir: "src-yaml", buildDir: "out" });
  assert.equal(l.foundryDir, "src-yaml");
  assert.equal(l.buildDir, "out");
  assert.equal(l.proofDir("straight"), "out/straight/proof");
  const partial = makeLayout({ foundryDir: "src-yaml" });
  assert.equal(partial.buildDir, "build", "an omitted field takes the default");
  assert.equal(makeLayout({}).foundryDir, "foundry");
});

test("a workspace exposes its layout (default when none is given)", () => {
  const ws: Workspace = new MemoryWorkspace({});
  assert.equal(ws.layout.foundryDir, "foundry");
  assert.equal(ws.layout.buildDir, "build");
  const custom = makeLayout({ foundryDir: "yaml" });
  assert.equal(new MemoryWorkspace({}, custom).layout.foundryDir, "yaml");
});

test("readDocuments: paths are relative to the foundry, sorted by folder (parts, filters, glyphs, flavors, fonts) then file name", async () => {
  const docs = await new MemoryWorkspace(files).readDocuments();
  // Folder order is the foundry's own order (today's FOUNDRY_DIRS); names sort by code unit, so "B" before "a".
  assert.deepEqual(docs.map((d) => d.path), [
    "parts/cup.yaml", "parts/stem.yml",
    "filters/skew.yaml",
    "glyphs/B.yaml", "glyphs/a.yaml", "glyphs/b.yaml",
    "flavors/base.yaml",
    "fonts/z.yaml",
  ]);
});

test("readDocuments: text is returned exactly as stored", async () => {
  const docs = await new MemoryWorkspace(files).readDocuments();
  for (const d of docs) assert.equal(d.text, files[`foundry/${d.path}`], d.path);
  assert.equal(docs.length, 8);
});

test("readDocuments: only .yaml and .yml files are read", async () => {
  const docs = await new MemoryWorkspace({
    "foundry/parts/ok.yaml": "a", "foundry/parts/ok2.yml": "b",
    "foundry/parts/notes.txt": "x", "foundry/parts/data.json": "x", "foundry/parts/ok.yaml.bak": "x", "foundry/parts/yaml": "x",
  }).readDocuments();
  assert.deepEqual(docs.map((d) => d.path), ["parts/ok.yaml", "parts/ok2.yml"]);
});

test("readDocuments: only the five document folders of the foundry are read", async () => {
  const docs = await new MemoryWorkspace({
    "foundry/parts/p.yaml": "a",
    "foundry/other/x.yaml": "x", "foundry/top.yaml": "x",
    "elsewhere/parts/y.yaml": "x", "top.yaml": "x", "build/parts/z.yaml": "x",
  }).readDocuments();
  assert.deepEqual(docs.map((d) => d.path), ["parts/p.yaml"]);
});

test("readDocuments: a missing subfolder is empty, and a missing foundry is empty", async () => {
  const some = await new MemoryWorkspace({ "foundry/fonts/f.yaml": "a" }).readDocuments();
  assert.deepEqual(some.map((d) => d.path), ["fonts/f.yaml"]);
  assert.deepEqual(await new MemoryWorkspace({}).readDocuments(), []);
});

test("readDocuments: a custom layout is honoured (foundry in another folder name)", async () => {
  const layout = makeLayout({ foundryDir: "src-yaml" });
  const ws = new MemoryWorkspace({
    "src-yaml/glyphs/a.yaml": "custom", "foundry/glyphs/a.yaml": "default-folder", "src-yaml/parts/p.yaml": "p",
  }, layout);
  const docs = await ws.readDocuments();
  assert.deepEqual(docs.map((d) => [d.path, d.text]), [["parts/p.yaml", "p"], ["glyphs/a.yaml", "custom"]]);
});

test("readDocuments: the same workspace answers the same way twice", async () => {
  const ws = new MemoryWorkspace(files);
  assert.deepEqual(await ws.readDocuments(), await ws.readDocuments());
  assert.deepEqual(await new MemoryWorkspace(files).readDocuments(), await ws.readDocuments());
});

test("readDocuments: the order does not depend on the order the files were listed", async () => {
  const reversed = Object.fromEntries(Object.entries(files).reverse());
  assert.deepEqual(await new MemoryWorkspace(reversed).readDocuments(), await new MemoryWorkspace(files).readDocuments());
});

test("write: text and bytes are recorded in `written`, keyed by the path given", async () => {
  const ws = new MemoryWorkspace({});
  const bytes = new Uint8Array([0, 1, 2, 255]);
  await ws.write("build/f/proof/a.svg", "<svg/>");
  await ws.write("build/f/blob.bin", bytes);
  assert.equal(ws.written.size, 2);
  assert.equal(ws.written.get("build/f/proof/a.svg"), "<svg/>");
  assert.deepEqual(ws.written.get("build/f/blob.bin"), bytes);
});

test("write: the proof folder from the layout is a valid write path", async () => {
  const ws = new MemoryWorkspace({}, makeLayout({ buildDir: "out" }));
  await ws.write(`${ws.layout.proofDir("f")}/regular.svg`, "<svg/>");
  assert.deepEqual([...ws.written.keys()], ["out/f/proof/regular.svg"]);
});

test("write: writing the same path again keeps the latest content", async () => {
  const ws = new MemoryWorkspace({});
  await ws.write("build/x.txt", "one");
  await ws.write("build/x.txt", "two");
  assert.equal(ws.written.size, 1);
  assert.equal(ws.written.get("build/x.txt"), "two");
});

test("write: a failed write leaves `written` untouched", async () => {
  const ws = new MemoryWorkspace({});
  await ws.write("build/ok.txt", "ok");
  await assert.rejects(ws.write("../bad.txt", "x"));
  assert.deepEqual([...ws.written.keys()], ["build/ok.txt"]);
});

// Paths that must be refused: they leave the root, or are not relative. Backslash is a separator on every platform.
const ESCAPES = [
  "../x.txt", "..", "a/../../x.txt", "build/../../x.txt", "../outside/x.txt",
  "/abs/x.txt", "/x.txt", "C:\\x.txt", "C:/x.txt", "c:x.txt", "D:\\build\\x.txt",
  "..\\x.txt", "\\x.txt", "build\\..\\..\\x.txt", "\\\\server\\share\\x.txt", "\\..\\x.txt",
];
for (const p of ESCAPES)
  test(`write: a path that escapes the root is an error naming the path and writes nothing: ${JSON.stringify(p)}`, async () => {
    const ws = new MemoryWorkspace({});
    await assert.rejects(ws.write(p, "x"), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.ok(e.message.includes(p), `message should name the path ${JSON.stringify(p)}, got: ${e.message}`);
      return true;
    });
    assert.equal(ws.written.size, 0);
  });

test("write: an empty path is an error and writes nothing", async () => {
  const ws = new MemoryWorkspace({});
  await assert.rejects(ws.write("", "x"));
  assert.equal(ws.written.size, 0);
});

test("readDocuments: a layout whose foundry is outside the root is an error naming the folder, and reads nothing", async () => {
  for (const dir of ["../outside", "/abs/foundry", "C:\\foundry", "..\\outside"]) {
    const attempt = async () => new MemoryWorkspace({ "outside/parts/p.yaml": "x", "../outside/parts/p.yaml": "x" }, makeLayout({ foundryDir: dir })).readDocuments();
    await assert.rejects(attempt(), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.ok(e.message.includes(dir), `message should name ${JSON.stringify(dir)}, got: ${e.message}`);
      return true;
    }, dir);
  }
});

test("two identical sequences of operations leave identical results", async () => {
  const run = async () => {
    const ws = new MemoryWorkspace(files);
    const docs = await ws.readDocuments();
    for (const d of docs) await ws.write(`${ws.layout.buildDir}/${d.path}.txt`, d.text.toUpperCase());
    return JSON.stringify([docs, [...ws.written.entries()]]);
  };
  assert.equal(await run(), await run());
});

// Hygiene (issue #47: "no foundry/build string literals left outside the layout"). A grep-style source test.
test("hygiene: no \"foundry\" or \"build\" string literal in tools/*.ts or src/core/*.ts outside the layout definition", () => {
  const LAYOUT_FILE = "src/core/workspace.ts";
  const sources = [
    ...readdirSync(join(repo, "tools")).filter((f) => f.endsWith(".ts")).map((f) => `tools/${f}`),
    ...readdirSync(join(repo, "src/core")).filter((f) => f.endsWith(".ts")).map((f) => `src/core/${f}`),
  ].filter((f) => !f.endsWith(".test.ts") && f !== LAYOUT_FILE && !f.endsWith(".d.ts"));
  assert.ok(sources.length > 10, "found the source files to scan");
  const literal = /(["'`])(?:foundry|build)(?:\1|[/\\])/;
  const hits: string[] = [];
  for (const f of sources) {
    const text = readFileSync(join(repo, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").split("\n");
    text.forEach((line, i) => {
      const code = line.replace(/(^|\s)\/\/.*$/, "$1");
      if (literal.test(code)) hits.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(hits, [], "move these into the layout (src/core/workspace.ts)");
});

test("hygiene: the pure workspace module imports nothing from Node", () => {
  const text = readFileSync(join(repo, "src/core/workspace.ts"), "utf8");
  assert.doesNotMatch(text, /from\s+["']node:/);
  assert.doesNotMatch(text, /require\(/);
});
