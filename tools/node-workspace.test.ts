// Independent tests for NodeWorkspace and for the CLIs' use of a workspace (issue #47). Written from the issue's
// contract only; the implementation did not exist. See src/core/workspace.test.ts for the API these tests assume:
//   tools/node-workspace.ts exports `class NodeWorkspace implements Workspace { constructor(root: string, layout?: Layout) }`
//   CLIs: `tools/check.ts [root]`, `tools/proof.ts [root]`, `tools/explain.ts <glyph> <name> --master <m> [--font <f>] [root]`
//   where `root` is the workspace root (the folder that CONTAINS foundry/ and build/), default: the current folder.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeWorkspace } from "./node-workspace.ts";
import { MemoryWorkspace, makeLayout } from "../src/core/workspace.ts";

const repo = fileURLToPath(new URL("..", import.meta.url));
const DIRS = ["parts", "filters", "glyphs", "flavors", "fonts"];
const tmp = () => mkdtempSync(join(tmpdir(), "ws-"));
const cleanup = (...dirs: string[]) => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); };
const put = (root: string, rel: string, text: string) => { mkdirSync(join(root, rel, ".."), { recursive: true }); writeFileSync(join(root, rel), text); };

/** Every file under a folder as sorted relative path -> bytes (hex), for byte-identity comparisons. */
const snapshot = (dir: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const walk = (d: string) => { for (const n of readdirSync(d).sort()) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else out[relative(dir, p).replaceAll("\\", "/")] = readFileSync(p).toString("hex"); } };
  if (existsSync(dir)) walk(dir);
  return out;
};

/** A temp root holding a copy of the repo's sample foundry under `foundryName`. */
const rootWithFoundry = (foundryName = "foundry") => {
  const root = tmp();
  cpSync(join(repo, "foundry"), join(root, foundryName), { recursive: true });
  return root;
};

// ---- reading ----

test("readDocuments: sorted by folder then name, only yaml/yml, paths relative to the foundry", async () => {
  const root = tmp();
  try {
    // Created in scrambled order; the folder order is parts, filters, glyphs, flavors, fonts (today's behaviour).
    put(root, "foundry/fonts/z.yaml", "z");
    put(root, "foundry/glyphs/b.yaml", "b");
    put(root, "foundry/glyphs/Z.yaml", "Z");
    put(root, "foundry/glyphs/a.yaml", "a");
    put(root, "foundry/parts/stem.yml", "stem");
    put(root, "foundry/parts/notes.txt", "ignored");
    put(root, "foundry/parts/ok.yaml.bak", "ignored");
    put(root, "foundry/other/x.yaml", "ignored");
    put(root, "foundry/top.yaml", "ignored");
    put(root, "top.yaml", "ignored");
    put(root, "build/parts/y.yaml", "ignored");
    const docs = await new NodeWorkspace(root).readDocuments();
    assert.deepEqual(docs.map((d) => [d.path, d.text]), [
      ["parts/stem.yml", "stem"], ["glyphs/Z.yaml", "Z"], ["glyphs/a.yaml", "a"], ["glyphs/b.yaml", "b"], ["fonts/z.yaml", "z"],
    ]);
  } finally { cleanup(root); }
});

test("readDocuments: missing subfolders are empty; a root with no foundry gives no documents", async () => {
  const root = tmp();
  try {
    assert.deepEqual(await new NodeWorkspace(root).readDocuments(), []);
    put(root, "foundry/fonts/f.yaml", "f");
    assert.deepEqual((await new NodeWorkspace(root).readDocuments()).map((d) => d.path), ["fonts/f.yaml"]);
  } finally { cleanup(root); }
});

test("readDocuments: text is read as UTF-8", async () => {
  const root = tmp();
  try {
    put(root, "foundry/parts/u.yaml", "name: caf\u00e9 \u2014 \u5b57\n");
    assert.equal((await new NodeWorkspace(root).readDocuments())[0]!.text, "name: caf\u00e9 \u2014 \u5b57\n");
  } finally { cleanup(root); }
});

test("a custom layout is honoured: the foundry can live in another folder name", async () => {
  const root = tmp();
  try {
    put(root, "src-yaml/glyphs/a.yaml", "custom");
    put(root, "foundry/glyphs/a.yaml", "default-folder");
    const ws = new NodeWorkspace(root, makeLayout({ foundryDir: "src-yaml" }));
    assert.deepEqual((await ws.readDocuments()).map((d) => [d.path, d.text]), [["glyphs/a.yaml", "custom"]]);
    assert.equal(ws.layout.foundryDir, "src-yaml");
    assert.equal(new NodeWorkspace(root).layout.foundryDir, "foundry");
  } finally { cleanup(root); }
});

test("MemoryWorkspace and NodeWorkspace give the same documents for the same files (the sample foundry)", async () => {
  const root = rootWithFoundry();
  try {
    // Build the memory side by listing the temp folder independently of NodeWorkspace.
    const mem: Record<string, string> = {};
    for (const d of DIRS) for (const f of readdirSync(join(root, "foundry", d))) mem[`foundry/${d}/${f}`] = readFileSync(join(root, "foundry", d, f), "utf8");
    const fromMemory = await new MemoryWorkspace(mem).readDocuments();
    const fromDisk = await new NodeWorkspace(root).readDocuments();
    assert.ok(fromDisk.length > 40, `the sample foundry has dozens of documents (got ${fromDisk.length})`);
    assert.deepEqual(fromDisk, fromMemory);
    assert.ok(fromDisk.every((d) => /^(parts|filters|glyphs|flavors|fonts)\/[^/]+\.ya?ml$/.test(d.path)), "paths are folder/file, relative to the foundry");
  } finally { cleanup(root); }
});

test("MemoryWorkspace and NodeWorkspace agree under a custom layout too", async () => {
  const root = rootWithFoundry("yaml-src");
  try {
    const layout = makeLayout({ foundryDir: "yaml-src" });
    const mem: Record<string, string> = {};
    for (const d of DIRS) for (const f of readdirSync(join(root, "yaml-src", d))) mem[`yaml-src/${d}/${f}`] = readFileSync(join(root, "yaml-src", d, f), "utf8");
    assert.deepEqual(await new NodeWorkspace(root, layout).readDocuments(), await new MemoryWorkspace(mem, layout).readDocuments());
  } finally { cleanup(root); }
});

test("readDocuments: a layout whose foundry is outside the root is an error naming the folder and reads nothing", async () => {
  const base = tmp();
  try {
    const root = join(base, "root");
    put(base, "outside/parts/p.yaml", "secret");
    mkdirSync(root);
    for (const dir of ["../outside", "..\\outside", join(base, "outside")]) {
      const attempt = async () => new NodeWorkspace(root, makeLayout({ foundryDir: dir })).readDocuments();
      await assert.rejects(attempt(), (e: unknown) => {
        assert.ok(e instanceof Error);
        assert.ok(e.message.includes(dir), `message should name ${JSON.stringify(dir)}, got: ${e.message}`);
        return true;
      }, dir);
    }
  } finally { cleanup(base); }
});

// ---- writing ----

test("write: creates missing folders and writes text exactly", async () => {
  const root = tmp();
  try {
    const ws = new NodeWorkspace(root);
    await ws.write("build/font/proof/regular.svg", "<svg>caf\u00e9</svg>\n");
    assert.equal(readFileSync(join(root, "build/font/proof/regular.svg"), "utf8"), "<svg>caf\u00e9</svg>\n");
    await ws.write("build/font/proof/regular.svg", "second");
    assert.equal(readFileSync(join(root, "build/font/proof/regular.svg"), "utf8"), "second", "an existing file is overwritten");
  } finally { cleanup(root); }
});

test("write: bytes are written byte for byte", async () => {
  const root = tmp();
  try {
    const bytes = new Uint8Array([0, 1, 2, 10, 13, 127, 128, 200, 255]);
    await new NodeWorkspace(root).write("build/x/blob.bin", bytes);
    assert.deepEqual(new Uint8Array(readFileSync(join(root, "build/x/blob.bin"))), bytes);
  } finally { cleanup(root); }
});

test("write: the root itself is created when it does not exist yet", async () => {
  const base = tmp();
  try {
    const root = join(base, "new", "root");
    await new NodeWorkspace(root).write("build/a.txt", "a");
    assert.equal(readFileSync(join(root, "build/a.txt"), "utf8"), "a");
  } finally { cleanup(base); }
});

test("write: the proof folder from a custom layout is a valid write path", async () => {
  const root = tmp();
  try {
    const ws = new NodeWorkspace(root, makeLayout({ buildDir: "out" }));
    await ws.write(`${ws.layout.proofDir("f")}/regular.svg`, "<svg/>");
    assert.equal(readFileSync(join(root, "out/f/proof/regular.svg"), "utf8"), "<svg/>");
    assert.equal(existsSync(join(root, "build")), false, "nothing is written under the default build folder");
  } finally { cleanup(root); }
});

const ESCAPES = (base: string) => [
  "../x.txt", "..", "a/../../x.txt", "build/../../x.txt", "../outside/pwn.txt",
  "/x.txt", "C:\\x.txt", "C:/x.txt", "c:x.txt",
  "..\\x.txt", "\\x.txt", "build\\..\\..\\x.txt", "\\\\server\\share\\x.txt", "\\..\\x.txt",
  join(base, "outside", "pwn.txt"), join(base, "x.txt"), // absolute paths that point at real places outside the root
];
test("write: a path that escapes the root is an error naming the path and writes nothing anywhere", async () => {
  const base = tmp();
  try {
    const root = join(base, "root");
    mkdirSync(root);
    mkdirSync(join(base, "outside"));
    for (const p of ESCAPES(base)) {
      await assert.rejects(new NodeWorkspace(root).write(p, "x"), (e: unknown) => {
        assert.ok(e instanceof Error);
        assert.ok(e.message.includes(p), `message should name the path ${JSON.stringify(p)}, got: ${e.message}`);
        return true;
      }, p);
    }
    assert.deepEqual(snapshot(base), {}, "no file was created under the root or beside it");
    assert.deepEqual(readdirSync(root), [], "the root is still empty (no folders created either)");
    assert.deepEqual(readdirSync(join(base, "outside")), []);
    assert.deepEqual(readdirSync(base).sort(), ["outside", "root"]);
  } finally { cleanup(base); }
});

test("write: an empty path is an error and writes nothing", async () => {
  const root = tmp();
  try {
    await assert.rejects(new NodeWorkspace(root).write("", "x"));
    assert.deepEqual(readdirSync(root), []);
  } finally { cleanup(root); }
});

// ---- determinism ----

test("two identical runs write byte-identical output", async () => {
  const run = async () => {
    const root = rootWithFoundry();
    const ws = new NodeWorkspace(root);
    for (const d of await ws.readDocuments()) await ws.write(`build/${d.path}.out`, d.text.toUpperCase());
    await ws.write("build/blob.bin", new Uint8Array([3, 2, 1]));
    return { root, files: snapshot(join(root, "build")) };
  };
  const a = await run(), b = await run();
  try {
    assert.ok(Object.keys(a.files).length > 40);
    assert.deepEqual(a.files, b.files);
  } finally { cleanup(a.root, b.root); }
});

// ---- hygiene ----

test("tools/foundry.ts is gone: the workspace replaced it", () => {
  assert.equal(existsSync(join(repo, "tools/foundry.ts")), false);
});

test("NodeWorkspace is the only code in tools/ and src/core/ that touches node:fs for the foundry or the build folder", () => {
  // The CLIs may still read the shipped schema, but must not read the foundry or write build output themselves.
  for (const f of ["check.ts", "explain.ts", "proof.ts"]) {
    const text = readFileSync(join(repo, "tools", f), "utf8");
    assert.doesNotMatch(text, /\b(writeFileSync|writeFile|mkdirSync|readdirSync)\b/, `${f} must write and list through the workspace`);
    assert.doesNotMatch(text, /from\s+["']\.\/foundry\.ts["']/, `${f} must not use the old foundry reader`);
  }
});

// ---- CLIs: take a root folder and use a workspace ----

type Run = { status: number | null; out: string };
const cli = (script: string, args: string[], cwd?: string): Run => {
  const r = spawnSync(process.execPath, [...process.execArgv, join(repo, "tools", script), ...args], { encoding: "utf8", cwd });
  return { status: r.status, out: r.stdout + r.stderr };
};

test("check.ts: takes a root folder (containing foundry/) and passes on the sample sources", () => {
  const root = rootWithFoundry();
  try { const r = cli("check.ts", [root]); assert.equal(r.status, 0, r.out); assert.match(r.out, /^OK:/m); } finally { cleanup(root); }
});

test("check.ts: with no argument the root is the current folder", () => {
  const root = rootWithFoundry(), elsewhere = tmp();
  try {
    const r = cli("check.ts", [], root);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^OK:/m);
    const empty = cli("check.ts", [], elsewhere); // not the repo's own foundry: nothing is found here
    assert.doesNotMatch(empty.out, /^OK: [1-9]\d* Part/m, "it looked in the current folder, not at a built-in path");
  } finally { cleanup(root, elsewhere); }
});

test("check.ts: a bad document is reported by its foundry-relative path, not an absolute one", () => {
  const root = rootWithFoundry();
  try {
    put(root, "foundry/parts/broken.yaml", "apiVersion: typemason/v1alpha1\nkind: Part\nmetadata: { name: broken }\nspec: [this, is, not, a, part]\n");
    const r = cli("check.ts", [root]);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /parts\/broken\.yaml/);
    assert.ok(!r.out.includes(root), "diagnostics must not leak the absolute root");
    assert.ok(!r.out.includes("foundry/parts/broken.yaml"), "paths are relative to the foundry, not the root");
  } finally { cleanup(root); }
});

test("explain.ts: takes a root folder as its last argument and explains a value", () => {
  const root = rootWithFoundry();
  try {
    const r = cli("explain.ts", ["a", "width", "--master", "bold", root]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /width/);
    // Same answer from a different root holding the same files.
    const root2 = rootWithFoundry();
    try { assert.equal(cli("explain.ts", ["a", "width", "--master", "bold", root2]).out, r.out); } finally { cleanup(root2); }
  } finally { cleanup(root); }
});

test("explain.ts: with no root the current folder is used", () => {
  const root = rootWithFoundry();
  try {
    const r = cli("explain.ts", ["a", "width", "--master", "bold"], root);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /width/);
  } finally { cleanup(root); }
});

test("proof.ts: writes the stacked pages and per-master SVGs under <root>/build, and nothing in the current folder", () => {
  const root = rootWithFoundry(), cwd = tmp();
  try {
    const r = cli("proof.ts", [root], cwd);
    assert.equal(r.status, 0, r.out);
    assert.ok(existsSync(join(root, "build/index.html")), "build/index.html (the fonts)");
    for (const font of ["first-slice", "straight"]) {
      assert.ok(existsSync(join(root, "build", font, "index.html")), `build/${font}/index.html`);
      const svgs = readdirSync(join(root, "build", font, "proof")).filter((f) => f.endsWith(".svg"));
      assert.ok(svgs.length >= 1, `${font} has per-master svgs`);
    }
    // first-slice declares four masters (foundry/fonts/first-slice.yaml: regular, bold, condensed, bold-condensed).
    assert.deepEqual(readdirSync(join(root, "build/first-slice/proof")).sort(), ["bold-condensed.svg", "bold.svg", "condensed.svg", "regular.svg"]);
    assert.deepEqual(readdirSync(cwd), [], "nothing is written relative to the current folder");
    assert.ok(!existsSync(join(root, "foundry", "build")), "nothing is written inside the foundry");
  } finally { cleanup(root, cwd); }
});

test("proof.ts: with no argument the root is the current folder", () => {
  const root = rootWithFoundry();
  try {
    const r = cli("proof.ts", [], root);
    assert.equal(r.status, 0, r.out);
    assert.ok(existsSync(join(root, "build/index.html")));
    assert.ok(existsSync(join(root, "build/first-slice/proof/regular.svg")));
  } finally { cleanup(root); }
});

test("proof.ts: two identical runs on two roots give byte-identical build trees", () => {
  const a = rootWithFoundry(), b = rootWithFoundry();
  try {
    assert.equal(cli("proof.ts", [a]).status, 0);
    assert.equal(cli("proof.ts", [b]).status, 0);
    const sa = snapshot(join(a, "build")), sb = snapshot(join(b, "build"));
    assert.ok(Object.keys(sa).length > 4);
    // The pages may print absolute locations in the console only; the files themselves must not depend on the root.
    assert.deepEqual(sa, sb);
  } finally { cleanup(a, b); }
});

test("proof.ts --font renders one font only", () => {
  const root = rootWithFoundry();
  try {
    const r = cli("proof.ts", [root, "--font", "straight"]);
    assert.equal(r.status, 0, r.out);
    assert.ok(existsSync(join(root, "build/straight/proof")));
    assert.ok(!existsSync(join(root, "build/first-slice/proof")), "the other font is not rendered");
  } finally { cleanup(root); }
});
