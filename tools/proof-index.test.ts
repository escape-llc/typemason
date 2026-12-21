// Tests for the stacked proof pages written by `tools/proof.ts` (issue #43) and for F01 on the `straight` font.
// Expected values are derived by hand from foundry/fonts/*.yaml: masters in file order, axis locations as written there,
// one link per Font in the foundry, sorted by file name (the list is read from foundry/fonts, so a new Font needs no edit here).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { bind, expand, format, load, place } from "../src/core/index.ts";
import type { Outline } from "../src/core/contracts.ts";
import { NodeWorkspace } from "./node-workspace.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const FONTS = readdirSync(fileURLToPath(new URL("../foundry/fonts", import.meta.url))).filter((f) => /\.ya?ml$/.test(f)).map((f) => f.replace(/\.ya?ml$/, "")).sort();
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];
const LOCATIONS = ["wght 400, wdth 100", "wght 700, wdth 100", "wght 400, wdth 75", "wght 700, wdth 75"];
// A temp workspace root holding a copy of the sample foundry; the build folder is written under it.
const tmpRoot = () => { const r = mkdtempSync(join(tmpdir(), "proofidx-")); cpSync(join(root, "foundry"), join(r, "foundry"), { recursive: true }); return r; };
const run = (cwd: string, args: string[]) => {
  const r = spawnSync(process.execPath, [...process.execArgv, join(root, "tools/proof.ts"), ...args], { cwd, encoding: "utf8" });
  return { status: r.status, out: r.stdout + r.stderr };
};

test("default mode writes 4 svgs per font, a stacked page per font and an index of fonts; the last line says what to open", () => {
  const cwd = tmpRoot();
  try {
    const r = run(cwd, [cwd]);
    assert.equal(r.status, 0, r.out);
    for (const font of FONTS) {
      assert.deepEqual(readdirSync(join(cwd, "build", font, "proof")).sort(), MASTERS.map((m) => `${m}.svg`).sort(), font);
      const html = readFileSync(join(cwd, "build", font, "index.html"), "utf8");
      const heads = [...html.matchAll(/<h2>([^<]*) <small>([^<]*)<\/small><\/h2>/g)].map((m) => [m[1], m[2]]);
      assert.deepEqual(heads, MASTERS.map((m, i) => [m, LOCATIONS[i]]), `${font}: one heading per master, in order`);
      for (const m of MASTERS) assert.ok(html.includes(`src="proof/${m}.svg"`), `${font}: image for ${m}`);
    }
    const top = readFileSync(join(cwd, "build", "index.html"), "utf8");
    assert.deepEqual([...top.matchAll(/<a href="([^"]*)">/g)].map((m) => m[1]), FONTS.map((f) => `${f}/index.html`));
    assert.match(r.out.trim().split("\n").pop()!, /build[\\/]index\.html$/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test("`--font` renders one font only, and two runs give byte-identical pages", () => {
  const a = tmpRoot(), b = tmpRoot();
  try {
    assert.equal(run(a, [a, "--font", "straight"]).status, 0);
    assert.equal(run(b, [b, "--font", "straight"]).status, 0);
    assert.ok(!existsSync(join(a, "build", "first-slice")));
    assert.deepEqual(readFileSync(join(a, "build", "index.html")), readFileSync(join(b, "build", "index.html")));
    assert.deepEqual(readFileSync(join(a, "build", "straight", "index.html")), readFileSync(join(b, "build", "straight", "index.html")));
    assert.notEqual(run(a, [a, "--font", "nosuch"]).status, 0);
  } finally { rmSync(a, { recursive: true, force: true }); rmSync(b, { recursive: true, force: true }); }
});

test("explicit outdir stays one font, svgs only, no pages", () => {
  const cwd = tmpRoot(), out = join(cwd, "out");
  try {
    assert.equal(run(cwd, [cwd, "out"]).status, 0);
    assert.deepEqual(readdirSync(out).sort(), MASTERS.map((m) => `${m}.svg`).sort());
    assert.ok(!existsSync(join(cwd, "build")));
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

// F01 (docs/LAWS.md) for the straight font: same contours, point counts and segment types in every master.
const shapeOf = (o: Outline) => o.contours.map((c) => `${1 + c.segments.reduce((n, s) => n + (s.type === "line" ? 1 : 3), 0)}:${c.segments.map((s) => s.type).join(",")}`);
test("F01 every glyph of the straight font has the same structure in all four masters", async () => {
  const schema = parse(readFileSync(join(root, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
  const files = await new NodeWorkspace(root).readDocuments();
  const l = load(files, schema);
  assert.ok(l.project, l.diagnostics.map(format).join("\n"));
  const b = bind(l.project, "straight");
  assert.ok(b.bound, "straight font binds");
  const doc = parse(files.find((f) => f.path === "fonts/straight.yaml")!.text).spec as { glyphs: string[] };
  assert.ok(doc.glyphs.length >= 30, "not vacuous");
  for (const g of doc.glyphs) {
    const shapes = MASTERS.map((m) => {
      const p = place(b.bound!, g, m);
      const e = p.skeleton ? expand(p.skeleton) : undefined;
      assert.deepEqual([...p.diagnostics, ...(e?.diagnostics ?? [])].filter((d) => d.severity === "error").map(format), [], `${g} ${m}`);
      return e?.outline ? shapeOf(e.outline) : [];
    });
    for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0], `${g}: regular vs another master`);
  }
});
