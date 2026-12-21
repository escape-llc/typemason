// Independent tests for tools/proof.ts (issue #34, M2d): `tools/proof.ts [foundry-dir] [outdir]` writes build/proof/<master>.svg.
// Contract: #14 comment 7897918060 section 5; docs/LAWS.md F02. Written without reading the implementation.
// The default output folder is build/proof, but these tests always pass an explicit outdir (in a temp folder) so the repo is untouched.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"]; // from foundry/fonts/first-slice.yaml
const run = (args: string[]) => {
  const r = spawnSync(process.execPath, [...process.execArgv, join(root, "tools/proof.ts"), ...args], { encoding: "utf8" });
  return { status: r.status, out: r.stdout + r.stderr };
};
const tmp = () => mkdtempSync(join(tmpdir(), "proof-"));
// A temp workspace root holding a copy of the sample foundry. The outdir argument is relative to the root, so it is "out".
const tmpRoot = () => { const r = tmp(); cpSync(join(root, "foundry"), join(r, "foundry"), { recursive: true }); return r; };
const guideY = (svg: string, name: string): number => {
  const m = svg.match(new RegExp(`<line\\b[^>]*data-guide="${name}"[^>]*>`));
  assert.ok(m, `guide ${name} present`);
  const y = m[0].match(/\by1="([^"]*)"/);
  assert.ok(y, `guide ${name} has y1`);
  return Number(y[1]);
};

test("writes one svg per master, nothing else, and exits 0", () => {
  const wr = tmpRoot(), out = join(wr, "out");
  try {
    const r = run([wr, "out"]);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(readdirSync(out).sort(), MASTERS.map((m) => `${m}.svg`).sort());
    for (const m of MASTERS) assert.ok(readFileSync(join(out, `${m}.svg`), "utf8").trimStart().startsWith("<svg"), `${m}.svg is an svg`);
  } finally { rmSync(wr, { recursive: true, force: true }); }
});

test("F02 two runs give byte-identical files", () => {
  const ra = tmpRoot(), rb = tmpRoot(), a = join(ra, "out"), b = join(rb, "out");
  try {
    assert.equal(run([ra, "out"]).status, 0);
    assert.equal(run([rb, "out"]).status, 0);
    for (const m of MASTERS) assert.deepEqual(readFileSync(join(a, `${m}.svg`)), readFileSync(join(b, `${m}.svg`)), m);
  } finally { rmSync(ra, { recursive: true, force: true }); rmSync(rb, { recursive: true, force: true }); }
});

test("guide lines come from the sources, not constants: grotesque x_height 0.52 * upm = 520, edited to 0.6 * upm = 600", () => {
  const dir = tmpRoot(), a = join(dir, "a"), b = join(dir, "b");
  try {
    assert.equal(run([dir, "a"]).status, 0);
    const f = join(dir, "foundry/flavors/grotesque.yaml");
    const text = readFileSync(f, "utf8");
    assert.ok(text.includes("x_height: 0.52 * upm"), "stale edit");
    writeFileSync(f, text.replace("x_height: 0.52 * upm", "x_height: 0.6 * upm"));
    assert.equal(run([dir, "b"]).status, 0);
    const d = (o: string, n: string) => guideY(readFileSync(join(o, "regular.svg"), "utf8"), "baseline") - guideY(readFileSync(join(o, "regular.svg"), "utf8"), n);
    assert.ok(Math.abs(d(a, "x-height") - 520) <= 0.011, `before: ${d(a, "x-height")}`);
    assert.ok(Math.abs(d(b, "x-height") - 600) <= 0.011, `after: ${d(b, "x-height")}`);
    assert.ok(Math.abs(d(b, "cap-height") - 840) <= 0.011, "cap height follows (1.4 * 600)");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("a broken foundry exits non-zero, writes no svg and names the problem", () => {
  const dir = tmpRoot(), out = join(dir, "out");
  try {
    const f = join(dir, "foundry/flavors/base.yaml");
    writeFileSync(f, readFileSync(f, "utf8").replace("x_height: 0.5 * upm", "x_height: 0.5 * nosuchtoken"));
    const r = run([dir, "out"]);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /flavors\/base\.yaml/);
    assert.equal(existsSync(join(out, "regular.svg")), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
