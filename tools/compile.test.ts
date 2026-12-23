// Wiring tests for `tools/compile.ts` (issue #59). fontc is not needed: the command is injected.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NodeWorkspace } from "./node-workspace.ts";
import { compileFonts, fontcCommand, ttfPath } from "./compile-lib.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const tmpRoot = () => { const r = mkdtempSync(join(tmpdir(), "compile-")); cpSync(join(root, "foundry"), join(r, "foundry"), { recursive: true }); return r; };
const node = (code: string) => ({ cmd: process.execPath, args: ["-e", code] });
const quiet = async <T>(f: () => Promise<T>): Promise<T> => { const l = console.log; console.log = () => {}; try { return await f(); } finally { console.log = l; } };

test("the hard-coded command is uvx fontc with the designspace and --output-file", () => {
  assert.deepEqual(fontcCommand("a.designspace", "a.ttf"), { cmd: "uvx", args: ["--python", "3.12", "fontc", "a.designspace", "--output-file", "a.ttf"] });
});

test("a failing command fails loudly, names the font, writes no ttf and the specimen is absent from the page", async () => {
  const wr = tmpRoot();
  try {
    const ws = new NodeWorkspace(wr);
    const r = await quiet(() => compileFonts(ws, "straight", () => node("process.exit(3)")));
    assert.deepEqual(r.failed, ["straight"]);
    assert.match(r.problems.join("\n"), /straight: .*exited with 3/);
    assert.ok(!existsSync(ws.locate(ttfPath(ws, "straight"))));
    assert.ok(existsSync(join(wr, "build/straight/straight.designspace")), "export still ran");
    assert.ok(!readFileSync(join(wr, "build/straight/index.html"), "utf8").includes("Specimen"));
  } finally { rmSync(wr, { recursive: true, force: true }); }
});

test("when a command succeeds and leaves a ttf, the page has the specimen and the index marks it; other fonts without a ttf do not", async () => {
  const wr = tmpRoot();
  try {
    const ws = new NodeWorkspace(wr);
    const r = await quiet(() => compileFonts(ws, "straight", (_d, ttf) => node(`require("fs").writeFileSync(${JSON.stringify(ttf)}, "x")`)));
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.built, ["straight"]);
    const page = readFileSync(join(wr, "build/straight/index.html"), "utf8");
    assert.ok(page.indexOf("<section id=\"specimen\">") > 0 && page.indexOf("<section id=\"specimen\">") < page.indexOf("<h2>regular"), "specimen above the masters");
    assert.match(page, /url\("straight\.ttf"\)/);
    assert.match(page, /data-axis="wght" min="400" max="700"/);
    const top = readFileSync(join(wr, "build/index.html"), "utf8");
    assert.equal([...top.matchAll(/<small>specimen<\/small>/g)].length, 1);
    assert.ok(!readFileSync(join(wr, "build/round/index.html"), "utf8").includes("Specimen"));
  } finally { rmSync(wr, { recursive: true, force: true }); }
});

test("one font failing does not stop the others, and the CLI exits non-zero", async () => {
  const wr = tmpRoot();
  try {
    const ws = new NodeWorkspace(wr);
    const r = await quiet(() => compileFonts(ws, undefined, (_d, ttf) => ttf.endsWith("straight.ttf") ? node("process.exit(1)") : node(`require("fs").writeFileSync(${JSON.stringify(ttf)}, "x")`), false));
    assert.deepEqual(r.failed, ["straight"]);
    assert.ok(r.built.length >= 1 && !r.built.includes("straight"));
    const cli = spawnSync(process.execPath, [...process.execArgv, join(root, "tools/compile.ts"), wr, "--font", "nosuch"], { encoding: "utf8" });
    assert.notEqual(cli.status, 0);
    assert.match(cli.stderr, /no such Font/);
  } finally { rmSync(wr, { recursive: true, force: true }); }
});


test("compileFonts passes each non-empty line the command prints (stdout and stderr) to onLog, in a trailing argument", async () => {
  const wr = tmpRoot();
  try {
    const ws = new NodeWorkspace(wr);
    const lines: string[] = [];
    const r = await quiet(() => compileFonts(ws, "straight", (_d, ttf) => node(`console.log("out-one"); console.error("err-two"); console.log(""); require("fs").writeFileSync(${JSON.stringify(ttf)}, "x")`), false, undefined, undefined, (l) => lines.push(l)));
    assert.deepEqual(r.problems, []);
    assert.ok(lines.includes("out-one") && lines.includes("err-two"), JSON.stringify(lines));
    assert.ok(lines.every((l) => l.trim().length > 0), "no empty lines");
    assert.equal(lines.filter((l) => l === "out-one").length, 1);
  } finally { rmSync(wr, { recursive: true, force: true }); }
});
