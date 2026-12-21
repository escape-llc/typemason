// Wiring tests for `tools/export.ts` (issue #55, arbiter-approved exception to independent authorship: the tool holds no logic).
// The content of the files is tested in src/core/export.test.ts; here only: where files land, the last line, and --font.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultLayout } from "../src/core/workspace.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const build = defaultLayout.buildDir;
const tmpRoot = () => { const r = mkdtempSync(join(tmpdir(), "export-")); cpSync(join(root, "foundry"), join(r, defaultLayout.foundryDir), { recursive: true }); return r; };
const run = (cwd: string, args: string[]) => {
  const r = spawnSync(process.execPath, [...process.execArgv, join(root, "tools/export.ts"), ...args], { cwd, encoding: "utf8" });
  return { status: r.status, out: r.stdout + r.stderr, lines: r.stdout.trim().split(/\r?\n/) };
};

test("--font straight writes build/straight/ (designspace and one ufo per master) and the last line names that folder", () => {
  const wr = tmpRoot();
  try {
    const r = run(wr, [wr, "--font", "straight"]);
    assert.equal(r.status, 0, r.out);
    const dir = join(wr, build, "straight");
    assert.equal(r.lines.at(-1), dir);
    assert.ok(existsSync(join(dir, "straight.designspace")));
    assert.deepEqual(readdirSync(join(dir, "ufo")).sort(), ["bold-condensed.ufo", "bold.ufo", "condensed.ufo", "regular.ufo"]);
    assert.ok(existsSync(join(dir, "ufo/regular.ufo/metainfo.plist")));
    assert.ok(!existsSync(join(wr, build, "first-slice")), "only the named Font is written");
  } finally { rmSync(wr, { recursive: true, force: true }); }
});

test("with no --font every Font is written under the build folder", () => {
  const wr = tmpRoot();
  try {
    const r = run(wr, [wr]);
    assert.equal(r.status, 0, r.out);
    assert.equal(r.lines.at(-1), join(wr, build));
    for (const f of ["straight", "first-slice"]) assert.ok(existsSync(join(wr, build, f, `${f}.designspace`)), f);
  } finally { rmSync(wr, { recursive: true, force: true }); }
});

test("an unknown --font exits 1, names the Font and writes nothing", () => {
  const wr = tmpRoot();
  try {
    const r = run(wr, [wr, "--font", "nope"]);
    assert.equal(r.status, 1);
    assert.match(r.out, /nope/);
    assert.ok(!existsSync(join(wr, build)));
  } finally { rmSync(wr, { recursive: true, force: true }); }
});
