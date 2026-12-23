// Tests for the first-run launch logic (issue #92). Expected values come from the slice 92 contract, SPEC section 14,
// and hand reasoning; nothing here was derived from reading launch.ts.
import { describe, expect, it } from "vitest";
import { defaultSettings } from "@core/settings.ts";
import { makeLayout } from "@core/workspace.ts";
import type { SourceFile } from "@core/project.ts";
import { decideLaunch, openFolder, seedFiles, seedWorkspace, startup, type LaunchDeps, type SeedFile } from "./launch.ts";

const files: SourceFile[] = [
  { path: "parts/b.yaml", text: "B" },
  { path: "glyphs/a.yaml", text: "A" },
  { path: "fonts/z.yaml", text: "Z" },
];
const settingsText = JSON.stringify(defaultSettings, null, 2) + "\n";

describe("decideLaunch", () => {
  it("null remembered means the default workspace, with no notice", () => {
    expect(decideLaunch({ remembered: null, rememberedExists: false })).toEqual({ kind: "default" });
    expect(decideLaunch({ remembered: null, rememberedExists: true })).toEqual({ kind: "default" });
  });
  it("an empty string counts as none", () => {
    expect(decideLaunch({ remembered: "", rememberedExists: true })).toEqual({ kind: "default" });
    expect(decideLaunch({ remembered: "", rememberedExists: false })).toEqual({ kind: "default" });
  });
  it("a remembered path that exists is opened", () => {
    expect(decideLaunch({ remembered: "C:/work/fonts", rememberedExists: true })).toEqual({ kind: "open", path: "C:/work/fonts" });
  });
  it("a remembered path that is missing falls back to default with the exact notice", () => {
    expect(decideLaunch({ remembered: "C:/gone/ws", rememberedExists: false })).toEqual({
      kind: "default",
      notice: 'Workspace "C:/gone/ws" was not found; opened the default workspace.',
    });
  });
});

describe("seedFiles", () => {
  it("puts foundry files under foundry/ in input order and the settings file last", () => {
    const out = seedFiles(files);
    expect(out.map((f) => f.path)).toEqual(["foundry/parts/b.yaml", "foundry/glyphs/a.yaml", "foundry/fonts/z.yaml", "typemason.settings.json"]);
    expect(out.slice(0, 3).map((f) => f.text)).toEqual(["B", "A", "Z"]);
  });
  it("the settings file holds the default settings as indented JSON with a trailing newline", () => {
    const out = seedFiles(files);
    expect(out[out.length - 1]).toEqual({ path: "typemason.settings.json", text: settingsText });
  });
  it("uses the folder and file names of a custom layout", () => {
    const out = seedFiles(files, makeLayout({ foundryDir: "src-fonts", settingsFile: "my.settings.json" }));
    expect(out.map((f) => f.path)).toEqual(["src-fonts/parts/b.yaml", "src-fonts/glyphs/a.yaml", "src-fonts/fonts/z.yaml", "my.settings.json"]);
  });
  it("an empty foundry still gives the settings file", () => {
    expect(seedFiles([])).toEqual([{ path: "typemason.settings.json", text: settingsText }]);
  });
});

/** A fake disk: a set of existing paths, a log of every call in order. */
function fakePort(existing: string[], failOn?: string) {
  const have = new Set(existing);
  const log: string[] = [];
  const store = new Map<string, string>();
  return {
    log, store, have,
    port: {
      exists: async (p: string) => { log.push(`exists ${p}`); return have.has(p); },
      write: async (p: string, t: string) => {
        log.push(`write ${p}`);
        if (p === failOn) throw new Error("disk full");
        have.add(p); store.set(p, t);
      },
    },
  };
}
const seeds: SeedFile[] = [{ path: "a.txt", text: "1" }, { path: "b/c.txt", text: "2" }, { path: "d.txt", text: "3" }];

describe("seedWorkspace", () => {
  it("writes every missing file, in order", async () => {
    const f = fakePort([]);
    const r = await seedWorkspace(seeds, f.port);
    expect(r).toEqual({ written: ["a.txt", "b/c.txt", "d.txt"], skipped: [] });
    expect([...f.store.entries()]).toEqual([["a.txt", "1"], ["b/c.txt", "2"], ["d.txt", "3"]]);
  });
  it("skips files that exist and never writes to them", async () => {
    const f = fakePort(["b/c.txt"]);
    const r = await seedWorkspace(seeds, f.port);
    expect(r).toEqual({ written: ["a.txt", "d.txt"], skipped: ["b/c.txt"] });
    expect(f.log).not.toContain("write b/c.txt");
    expect(f.store.has("b/c.txt")).toBe(false);
  });
  it("never overwrites: when everything exists nothing is written", async () => {
    const f = fakePort(seeds.map((s) => s.path));
    const r = await seedWorkspace(seeds, f.port);
    expect(r).toEqual({ written: [], skipped: ["a.txt", "b/c.txt", "d.txt"] });
    expect(f.log.filter((l) => l.startsWith("write"))).toEqual([]);
  });
  it("a second run writes nothing", async () => {
    const f = fakePort([]);
    await seedWorkspace(seeds, f.port);
    f.log.length = 0;
    const r = await seedWorkspace(seeds, f.port);
    expect(r.written).toEqual([]);
    expect(r.skipped).toEqual(["a.txt", "b/c.txt", "d.txt"]);
    expect(f.log.filter((l) => l.startsWith("write"))).toEqual([]);
  });
  it("a write failure rejects with an Error naming the path", async () => {
    const f = fakePort([], "b/c.txt");
    const err = await seedWorkspace(seeds, f.port).then(() => undefined, (e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toContain("b/c.txt");
  });
  it("handles an empty list", async () => {
    const f = fakePort([]);
    expect(await seedWorkspace([], f.port)).toEqual({ written: [], skipped: [] });
  });
});

/** Fake LaunchDeps recording every call in order. */
function fakeDeps(o: { remembered?: string | null; exists?: Record<string, boolean>; loadFails?: boolean; loaded?: SourceFile[] } = {}) {
  const calls: string[] = [];
  const loaded = o.loaded ?? [{ path: "parts/x.yaml", text: "X" }];
  const deps: LaunchDeps = {
    settings: {
      getLastWorkspace: async () => { calls.push("getLast"); return o.remembered ?? null; },
      setLastWorkspace: async (p) => { calls.push(`setLast ${p}`); },
    },
    defaultWorkspacePath: async () => { calls.push("default"); return "APPDATA/workspace"; },
    exists: async (p) => { calls.push(`exists ${p}`); return o.exists?.[p] ?? false; },
    seed: async (p) => { calls.push(`seed ${p}`); },
    load: async (p) => { calls.push(`load ${p}`); if (o.loadFails) throw new Error("cannot read"); return loaded; },
  };
  return { deps, calls, loaded };
}

describe("startup", () => {
  it("default path: seeds the default path, loads it, remembers nothing, no notice", async () => {
    const f = fakeDeps({ remembered: null });
    const r = await startup(f.deps);
    expect(f.calls).toContain("seed APPDATA/workspace");
    expect(f.calls).toContain("load APPDATA/workspace");
    expect(f.calls.some((c) => c.startsWith("setLast"))).toBe(false);
    expect(f.calls.indexOf("seed APPDATA/workspace")).toBeLessThan(f.calls.indexOf("load APPDATA/workspace"));
    expect(r).toEqual({ path: "APPDATA/workspace", files: f.loaded });
    expect("notice" in r).toBe(false);
  });
  it("open path: no seeding, loads the remembered path, remembers nothing", async () => {
    const f = fakeDeps({ remembered: "C:/mine", exists: { "C:/mine": true } });
    const r = await startup(f.deps);
    expect(f.calls.some((c) => c.startsWith("seed"))).toBe(false);
    expect(f.calls).toContain("load C:/mine");
    expect(f.calls.some((c) => c.startsWith("setLast"))).toBe(false);
    expect(r).toEqual({ path: "C:/mine", files: f.loaded });
  });
  it("missing remembered path: seeds and loads the default, with the notice", async () => {
    const f = fakeDeps({ remembered: "C:/gone", exists: { "C:/gone": false } });
    const r = await startup(f.deps);
    expect(f.calls).toContain("seed APPDATA/workspace");
    expect(f.calls).toContain("load APPDATA/workspace");
    expect(f.calls).not.toContain("load C:/gone");
    expect(f.calls.some((c) => c.startsWith("setLast"))).toBe(false);
    expect(r).toEqual({
      path: "APPDATA/workspace",
      files: f.loaded,
      notice: 'Workspace "C:/gone" was not found; opened the default workspace.',
    });
  });
  it("checks existence on the remembered path", async () => {
    const f = fakeDeps({ remembered: "C:/mine", exists: { "C:/mine": true } });
    await startup(f.deps);
    expect(f.calls).toContain("exists C:/mine");
  });
  it("an empty remembered string behaves as none", async () => {
    const f = fakeDeps({ remembered: "" });
    const r = await startup(f.deps);
    expect(r.path).toBe("APPDATA/workspace");
    expect(r.notice).toBeUndefined();
  });
});

describe("openFolder", () => {
  it("null (dialog cancelled) returns null and calls nothing", async () => {
    const f = fakeDeps();
    expect(await openFolder(f.deps, null)).toBeNull();
    expect(f.calls).toEqual([]);
  });
  it("loads, then remembers, and returns the path and files", async () => {
    const f = fakeDeps();
    const r = await openFolder(f.deps, "D:/other");
    expect(f.calls).toEqual(["load D:/other", "setLast D:/other"]);
    expect(r).toEqual({ path: "D:/other", files: f.loaded });
  });
  it("a load rejection means the path is not remembered and the error propagates", async () => {
    const f = fakeDeps({ loadFails: true });
    const err = await openFolder(f.deps, "D:/bad").then(() => undefined, (e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toBe("cannot read");
    expect(f.calls.some((c) => c.startsWith("setLast"))).toBe(false);
  });
});
