// Conformance suite for issue #91: one set of cases, run against every Workspace implementation. The expected answers
// come from SPEC.md section 14 (the workspace manager and settings rules) and the issue's refined contract, never from
// how any implementation behaves. TauriWorkspace is built over a fake in-memory FsPort written here.
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryWorkspace, makeLayout, type Layout, type Workspace } from "../../core/workspace.ts";
import { NodeWorkspace } from "../../../tools/node-workspace.ts";
import { TauriWorkspace } from "./tauri-workspace.ts";

// ---- a fake FsPort (contract: paths relative to the root, '/' separated) ----

type Entry = { name: string; isFile: boolean; isDirectory: boolean };
interface FsPort {
  readDir(path: string): Promise<Entry[]>;
  readText(path: string): Promise<string | undefined>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
}

class FakePort implements FsPort {
  readonly store = new Map<string, Uint8Array>();
  constructor(files: Record<string, string>) { for (const [k, v] of Object.entries(files)) this.store.set(k, new TextEncoder().encode(v)); }
  async readDir(path: string): Promise<Entry[]> {
    const prefix = path === "" ? "" : `${path}/`;
    const seen = new Map<string, Entry>();
    for (const k of this.store.keys()) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length), slash = rest.indexOf("/");
      if (slash === -1) seen.set(rest, { name: rest, isFile: true, isDirectory: false });
      else { const d = rest.slice(0, slash); if (!seen.has(d)) seen.set(d, { name: d, isFile: false, isDirectory: true }); }
    }
    return [...seen.values()];
  }
  async readText(path: string): Promise<string | undefined> {
    // like the real plugin, reading a FOLDER is an error, not an absent file (arbiter edit, #91)
    if ([...this.store.keys()].some((k) => k.startsWith(`${path}/`))) throw new Error(`${path} is a directory`);
    const b = this.store.get(path);
    return b === undefined ? undefined : new TextDecoder().decode(b);
  }
  async writeFile(path: string, data: Uint8Array): Promise<void> { this.store.set(path, data.slice()); }
}

// ---- the three implementations behind one small harness ----

type Harness = {
  ws: Workspace;
  /** Bytes of a file the workspace wrote, or undefined if it wrote nothing there. */
  observe(path: string): Promise<Uint8Array | undefined>;
  /** Paths of everything written (not counting the starting files). */
  writtenPaths(): string[];
};
type Make = (files: Record<string, string>, layout?: Layout) => Harness;

const bytesOf = (d: string | Uint8Array): Uint8Array => (typeof d === "string" ? new TextEncoder().encode(d) : d);
const tmpDirs: string[] = [];
afterEach(() => { while (tmpDirs.length) rmSync(tmpDirs.pop()!, { recursive: true, force: true }); });

const walk = (root: string, rel = ""): string[] => {
  const out: string[] = [];
  for (const n of readdirSync(join(root, rel)).sort()) {
    const r = rel === "" ? n : `${rel}/${n}`;
    if (statSync(join(root, r)).isDirectory()) out.push(...walk(root, r)); else out.push(r);
  }
  return out;
};

const makers: Record<string, Make> = {
  MemoryWorkspace: (files, layout) => {
    const ws = new MemoryWorkspace(files, layout);
    return { ws, observe: async (p) => (ws.written.has(p) ? bytesOf(ws.written.get(p)!) : undefined), writtenPaths: () => [...ws.written.keys()] };
  },
  NodeWorkspace: (files, layout) => {
    const root = mkdtempSync(join(tmpdir(), "tm-conf-"));
    tmpDirs.push(root);
    for (const [k, v] of Object.entries(files)) { mkdirSync(join(root, k, ".."), { recursive: true }); writeFileSync(join(root, k), v); }
    const ws = new NodeWorkspace(root, layout);
    const before = new Set(walk(root));
    return {
      ws,
      observe: async (p) => { try { return new Uint8Array(readFileSync(join(root, p))); } catch { return undefined; } },
      writtenPaths: () => walk(root).filter((f) => !before.has(f)),
    };
  },
  TauriWorkspace: (files, layout) => {
    const port = new FakePort(files);
    const ws = new TauriWorkspace(port, layout);
    const before = new Set(port.store.keys());
    return { ws, observe: async (p) => port.store.get(p), writtenPaths: () => [...port.store.keys()].filter((k) => !before.has(k)) };
  },
};

const hex = (b: Uint8Array | undefined) => (b === undefined ? undefined : Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join(""));

describe.each(Object.entries(makers))("Workspace conformance: %s", (_name, make) => {
  // ---- readDocuments ----

  it("orders documents by folder (parts, filters, glyphs, flavors, fonts) then by code-unit name", async () => {
    const { ws } = make({
      "foundry/fonts/z.yaml": "z",
      "foundry/flavors/f.yaml": "f",
      "foundry/glyphs/b.yaml": "b",
      "foundry/glyphs/Z.yaml": "Z",
      "foundry/glyphs/a.yaml": "a",
      "foundry/glyphs/B.yml": "B",
      "foundry/filters/m.yaml": "m",
      "foundry/parts/stem.yml": "stem",
      "foundry/parts/arm.yaml": "arm",
    });
    const docs = await ws.readDocuments();
    expect(docs.map((d) => d.path)).toEqual([
      "parts/arm.yaml", "parts/stem.yml",
      "filters/m.yaml",
      "glyphs/B.yml", "glyphs/Z.yaml", "glyphs/a.yaml", "glyphs/b.yaml", // uppercase sorts before lowercase
      "flavors/f.yaml",
      "fonts/z.yaml",
    ]);
    expect(docs.map((d) => d.text)).toEqual(["arm", "stem", "m", "B", "Z", "a", "b", "f", "z"]);
  });

  it("reads only .yaml/.yml files directly in each folder", async () => {
    const { ws } = make({
      "foundry/parts/ok.yaml": "ok",
      "foundry/parts/ok2.yml": "ok2",
      "foundry/parts/notes.txt": "no",
      "foundry/parts/upper.YAML": "no",
      "foundry/parts/ok.yaml.bak": "no",
      "foundry/parts/sub/deep.yaml": "no",
      "foundry/parts/dir.yaml/inner.yaml": "no", // a FOLDER whose name ends in .yaml is not a document (arbiter addition, #91)
      "foundry/other/x.yaml": "no",
      "foundry/top.yaml": "no",
      "parts/outside.yaml": "no",
    });
    expect((await ws.readDocuments()).map((d) => d.path)).toEqual(["parts/ok.yaml", "parts/ok2.yml"]);
  });

  it("gives paths relative to the foundry, not the root", async () => {
    const { ws } = make({ "foundry/glyphs/a.yaml": "a" });
    expect((await ws.readDocuments()).map((d) => d.path)).toEqual(["glyphs/a.yaml"]);
  });

  it("treats absent folders as empty", async () => {
    const { ws } = make({ "foundry/glyphs/a.yaml": "a" });
    expect((await ws.readDocuments()).map((d) => d.path)).toEqual(["glyphs/a.yaml"]);
  });

  it("gives no documents for a wholly absent foundry", async () => {
    const { ws } = make({ "unrelated.txt": "x" });
    expect(await ws.readDocuments()).toEqual([]);
  });

  it("honours a custom layout's foundry folder", async () => {
    const layout = makeLayout({ foundryDir: "my/fnd" });
    const { ws } = make({ "my/fnd/parts/a.yaml": "mine", "foundry/parts/b.yaml": "decoy" }, layout);
    expect(ws.layout.foundryDir).toBe("my/fnd");
    expect((await ws.readDocuments()).map((d) => [d.path, d.text])).toEqual([["parts/a.yaml", "mine"]]);
  });

  it("is deterministic: the same input twice gives equal output", async () => {
    const files = { "foundry/glyphs/b.yaml": "b", "foundry/glyphs/a.yaml": "a", "foundry/parts/p.yaml": "p" };
    const one = make(files).ws, two = make(files).ws;
    const first = await one.readDocuments();
    expect(await one.readDocuments()).toEqual(first);
    expect(await two.readDocuments()).toEqual(first);
  });

  // ---- readSettings ----

  it("gives defaults and no diagnostics when the settings file is absent", async () => {
    const r = await make({}).ws.readSettings();
    expect(r.diagnostics).toEqual([]);
    expect(r.settings.version).toBe(1);
    expect(r.settings.defaultBackend).toBe("fontc");
    expect(Object.keys(r.settings.backends).sort()).toEqual(["fontc", "fontmake"]);
  });

  it("parses a valid settings file", async () => {
    const text = JSON.stringify({ version: 1, defaultBackend: "mine", backends: { mine: { kind: "none", command: ["tool"], output: "static" } } });
    const r = await make({ "typemason.settings.json": text }).ws.readSettings();
    expect(r.diagnostics).toEqual([]);
    expect(r.settings).toEqual({ version: 1, defaultBackend: "mine", backends: { mine: { kind: "none", command: ["tool"], output: "static" } }, stages: {} });
  });

  it("reports invalid JSON as diagnostics naming the settings file", async () => {
    const r = await make({ "typemason.settings.json": "{ not json" }).ws.readSettings();
    expect(r.diagnostics.length).toBeGreaterThan(0);
    for (const d of r.diagnostics) { expect(d.severity).toBe("error"); expect(d.span.file).toBe("typemason.settings.json"); }
  });

  it("reports a wrong shape as diagnostics naming the settings file", async () => {
    const r = await make({ "typemason.settings.json": JSON.stringify({ version: 1, defaultBackend: "nope", backends: {} }) }).ws.readSettings();
    expect(r.diagnostics.length).toBeGreaterThan(0);
    for (const d of r.diagnostics) expect(d.span.file).toBe("typemason.settings.json");
  });

  // ---- write ----

  it("writes a string as UTF-8", async () => {
    const h = make({});
    await h.ws.write("build/note.txt", "h\u00e9llo \u20ac \u{1F600}");
    expect(hex(await h.observe("build/note.txt"))).toBe(hex(new TextEncoder().encode("h\u00e9llo \u20ac \u{1F600}")));
    // hand check: "é" is c3 a9 and "€" is e2 82 ac
    expect(hex(await h.observe("build/note.txt"))).toContain("c3a9");
    expect(hex(await h.observe("build/note.txt"))).toContain("e282ac");
  });

  it("writes a Uint8Array as its exact bytes", async () => {
    const h = make({});
    const raw = new Uint8Array([0x00, 0xff, 0xc3, 0x28, 0x80, 0x0a, 0x0d]); // includes invalid UTF-8
    await h.ws.write("build/f.bin", raw);
    expect(hex(await h.observe("build/f.bin"))).toBe("00ffc32880" + "0a0d");
  });

  it("creates nested folders on write", async () => {
    const h = make({});
    await h.ws.write("build/font/proof/a/b.svg", "<svg/>");
    expect(hex(await h.observe("build/font/proof/a/b.svg"))).toBe(hex(new TextEncoder().encode("<svg/>")));
  });

  it("overwrites an existing file", async () => {
    const h = make({});
    await h.ws.write("build/x.txt", "one");
    await h.ws.write("build/x.txt", "two");
    expect(hex(await h.observe("build/x.txt"))).toBe(hex(new TextEncoder().encode("two")));
  });

  it.each([
    ["empty path", ""],
    ["a '..' segment", ".."],
    ["a nested '..' segment", "a/../b"],
    ["a leading '..' with a name", "../escape.txt"],
    ["an absolute posix path", "/x"],
    ["an absolute backslash path", "\\x"],
    ["a drive path", "C:/x"],
  ])("rejects a write with %s, naming the path, and writes nothing", async (_label, path) => {
    const h = make({ "foundry/parts/a.yaml": "a" });
    await expect(h.ws.write(path, "data")).rejects.toThrow(path === "" ? /./ : new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    const err = await h.ws.write(path, "data").then(() => undefined, (e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toContain(path);
    expect(h.writtenPaths()).toEqual([]);
  });

  it("is deterministic on write: the same input twice gives the same bytes", async () => {
    const a = make({}), b = make({});
    await a.ws.write("build/o.bin", new Uint8Array([1, 2, 3]));
    await b.ws.write("build/o.bin", new Uint8Array([1, 2, 3]));
    await b.ws.write("build/o.bin", new Uint8Array([1, 2, 3]));
    expect(hex(await b.observe("build/o.bin"))).toBe(hex(await a.observe("build/o.bin")));
  });
});
