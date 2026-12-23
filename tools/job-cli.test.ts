// End-to-end tests for `tools/job-cli.ts` (issue #93 slice A). Written from the contract only; the CLI did not exist.
// The CLI is spawned like tools/compile.test.ts spawns compile.ts (process.execPath + process.execArgv, which carries tsx).
// Fake back-ends are `node -e` commands in the workspace settings file, as in tools/jobs.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeCommand, parseItem } from "../src/core/jobwire.ts";
import type { JobEvent, JobResult } from "../src/core/jobs.ts";

type Item = JobEvent | JobResult;
const isResult = (x: Item): x is JobResult => "ok" in x;
const repo = fileURLToPath(new URL("..", import.meta.url));
const cli = join(repo, "tools/job-cli.ts");
const tmpRoot = () => { const r = mkdtempSync(join(tmpdir(), "jobcli-")); cpSync(join(repo, "foundry"), join(r, "foundry"), { recursive: true }); return r; };
const settings = (code: string) => JSON.stringify({ version: 1, defaultBackend: "fake", backends: { fake: { kind: "fontc", output: "variable", command: [process.execPath, "-e", code] } } });
const run = (id: string, kind: string, args: Record<string, unknown> = {}) => encodeCommand({ type: "run", request: { id, kind, args } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A running CLI: stdout split into lines as they arrive, stderr kept whole. */
class Cli {
  child: ChildProcessWithoutNullStreams;
  lines: string[] = [];
  err = "";
  private buf = "";
  exit: Promise<number | null>;
  constructor(root: string) {
    this.child = spawn(process.execPath, [...process.execArgv, cli, root], { stdio: ["pipe", "pipe", "pipe"] });
    this.child.stdout.setEncoding("utf8").on("data", (d: string) => {
      this.buf += d;
      const parts = this.buf.split("\n");
      this.buf = parts.pop()!;
      this.lines.push(...parts);
    });
    this.child.stderr.setEncoding("utf8").on("data", (d: string) => { this.err += d; });
    this.exit = new Promise((r) => this.child.on("close", (code) => r(code)));
  }
  send(line: string) { this.child.stdin.write(line + "\n"); }
  end() { this.child.stdin.end(); }
  /** Every complete stdout line must parse as an item; the (possibly partial) tail must be empty once the process ended. */
  items(): Item[] {
    return this.lines.map((l, i) => {
      const p = parseItem(l);
      assert.ok(p.ok, `stdout line ${i} is not an item line: ${JSON.stringify(l.slice(0, 200))}`);
      return (p as { ok: true; item: Item }).item;
    });
  }
  async until(pred: () => boolean, ms: number, what: string) {
    const t0 = Date.now();
    while (!pred()) {
      if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}; stdout=${JSON.stringify(this.lines.slice(-5))} stderr=${JSON.stringify(this.err.slice(-500))}`);
      await sleep(25);
    }
  }
  hasResult(id: string) { return this.lines.some((l) => { const p = parseItem(l); return p.ok && isResult(p.item) && p.item.id === id; }); }
  /** Close stdin, wait for exit, and return the code (kills the process if it hangs). */
  async finish(ms = 60000): Promise<number | null> {
    this.end();
    const t = setTimeout(() => this.child.kill(), ms);
    try { return await this.exit; } finally { clearTimeout(t); }
  }
  kill() { this.child.kill(); }
}
const forJob = (items: Item[], id: string) => items.filter((x) => x.id === id);
/** For one job: events with seq 0,1,2.. then exactly one result, last. */
const wellFormed = (items: Item[], id: string): JobResult => {
  const mine = forJob(items, id);
  const results = mine.filter(isResult);
  assert.equal(results.length, 1, `job ${id}: exactly one result`);
  assert.ok(isResult(mine[mine.length - 1]!), `job ${id}: result is last`);
  const events = mine.filter((x): x is JobEvent => !isResult(x));
  assert.deepEqual(events.map((e) => e.seq), events.map((_, i) => i));
  return results[0]!;
};

test("no workspace root argument: exit code 2 and a usage message on stderr", { timeout: 60000 }, () => {
  const r = spawnSync(process.execPath, [...process.execArgv, cli], { encoding: "utf8", timeout: 50000, input: "" });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /usage/i);
  assert.equal(r.stdout, "");
});

test("a check run: events, then exactly one ok result; stdout is only item lines; exit 0 after stdin closes", { timeout: 90000 }, async () => {
  const root = tmpRoot(), c = new Cli(root);
  try {
    c.send(run("c1", "check"));
    await c.until(() => c.hasResult("c1"), 60000, "the check result");
    assert.equal(await c.finish(), 0, c.err);
    const items = c.items();
    const r = wellFormed(items, "c1");
    assert.equal(r.ok, true, JSON.stringify(r.diagnostics));
    assert.ok(forJob(items, "c1").some((x) => !isResult(x) && x.phase === "check"));
    assert.equal(items.length, forJob(items, "c1").length, "no other ids on stdout");
  } finally { c.kill(); rmSync(root, { recursive: true, force: true }); }
});

test("a malformed command line gives one failed result with id \"\" and an error diagnostic; the CLI keeps working", { timeout: 90000 }, async () => {
  const root = tmpRoot(), c = new Cli(root);
  try {
    c.send("this is not json");
    c.send('{"type":"run","request":{"id":"","kind":"check"}}');
    c.send(run("after", "check"));
    await c.until(() => c.hasResult("after"), 60000, "the job after the bad lines");
    assert.equal(await c.finish(), 0, c.err);
    const items = c.items();
    const blank = forJob(items, "").filter(isResult);
    assert.equal(blank.length, 2, "one failed result per bad line");
    for (const r of blank) {
      assert.equal(r.ok, false);
      assert.deepEqual(r.outputs, []);
      assert.equal(r.diagnostics.length, 1);
      assert.equal(r.diagnostics[0]!.severity, "error");
      assert.ok(r.diagnostics[0]!.message.length > 0);
    }
    assert.ok(c.err.length > 0, "the parse error is also written to stderr");
    assert.equal(wellFormed(items, "after").ok, true);
  } finally { c.kill(); rmSync(root, { recursive: true, force: true }); }
});

test("an unknown kind ends with one failed result", { timeout: 60000 }, async () => {
  const root = tmpRoot(), c = new Cli(root);
  try {
    c.send(run("u1", "no-such-kind"));
    await c.until(() => c.hasResult("u1"), 40000, "the unknown-kind result");
    assert.equal(await c.finish(), 0, c.err);
    const r = wellFormed(c.items(), "u1");
    assert.equal(r.ok, false);
    assert.match(JSON.stringify(forJob(c.items(), "u1")), /no-such-kind/);
  } finally { c.kill(); rmSync(root, { recursive: true, force: true }); }
});

test("an export job (the libraries print to the console) leaves stdout with item lines only", { timeout: 90000 }, async () => {
  const root = tmpRoot(), c = new Cli(root);
  try {
    c.send(run("e1", "export", { font: "straight" }));
    await c.until(() => c.hasResult("e1"), 60000, "the export result");
    assert.equal(await c.finish(), 0, c.err);
    const items = c.items(); // asserts every stdout line parses as an item
    const r = wellFormed(items, "e1");
    assert.equal(r.ok, true, JSON.stringify(r.diagnostics));
    assert.ok(r.outputs.some((o) => o.endsWith("straight.designspace")));
    assert.ok(existsSync(join(root, "build/straight/straight.designspace")));
  } finally { c.kill(); rmSync(root, { recursive: true, force: true }); }
});

test("two jobs with different ids both end with one result each", { timeout: 90000 }, async () => {
  const root = tmpRoot(), c = new Cli(root);
  try {
    c.send(run("a", "check"));
    c.send(run("b", "check"));
    await c.until(() => c.hasResult("a") && c.hasResult("b"), 60000, "both results");
    assert.equal(await c.finish(), 0, c.err);
    const items = c.items();
    assert.equal(wellFormed(items, "a").ok, true);
    assert.equal(wellFormed(items, "b").ok, true);
    assert.equal(items.length, forJob(items, "a").length + forJob(items, "b").length);
  } finally { c.kill(); rmSync(root, { recursive: true, force: true }); }
});

test("a compile run streams the back-end's stdout and stderr lines as log events without progress", { timeout: 120000 }, async () => {
  const root = tmpRoot(), c = new Cli(root);
  try {
    writeFileSync(join(root, "typemason.settings.json"), settings(
      "console.log('fake-out-line'); console.error('fake-err-line'); require('fs').writeFileSync(process.argv[3], 'stub')"));
    c.send(run("k1", "compile", { font: "straight" }));
    await c.until(() => c.hasResult("k1"), 100000, "the compile result");
    assert.equal(await c.finish(), 0, c.err);
    const items = c.items();
    const r = wellFormed(items, "k1");
    assert.equal(r.ok, true, JSON.stringify(r.diagnostics));
    assert.ok(r.outputs.includes("build/straight/straight.ttf"), r.outputs.join(","));
    const logs = forJob(items, "k1").filter((x): x is JobEvent => !isResult(x) && x.phase === "log");
    for (const want of ["fake-out-line", "fake-err-line"]) {
      const hit = logs.filter((e) => e.message === want);
      assert.equal(hit.length, 1, `one log event for ${want}`);
      assert.equal(hit[0]!.progress, undefined, "a log event carries no progress");
    }
    assert.ok(logs.every((e) => e.message.trim().length > 0), "no empty log lines");
  } finally { c.kill(); rmSync(root, { recursive: true, force: true }); }
});

test("cancel while the back-end runs: prompt cancelled result and the child process is gone", { timeout: 120000 }, async () => {
  const root = tmpRoot(), c = new Cli(root);
  const pidFile = join(root, "fake.pid");
  let pid = 0;
  try {
    writeFileSync(join(root, "typemason.settings.json"), settings(
      `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 120000)`));
    c.send(run("slow", "compile", { font: "straight" }));
    await c.until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").length > 0, 90000, "the fake back-end to start");
    pid = Number(readFileSync(pidFile, "utf8"));
    assert.ok(alive(pid), "the fake back-end is running before the cancel");
    const t0 = Date.now();
    c.send(encodeCommand({ type: "cancel", id: "slow" }));
    await c.until(() => c.hasResult("slow"), 10000, "the cancelled result");
    assert.ok(Date.now() - t0 < 10000);
    const r = wellFormed(c.items(), "slow");
    assert.equal(r.cancelled, true);
    assert.equal(r.ok, false);
    await c.until(() => !alive(pid), 5000, "the fake back-end process to exit");
    assert.equal(await c.finish(), 0, c.err);
  } finally {
    c.kill();
    if (pid && alive(pid)) { try { process.kill(pid); } catch { /* already gone */ } }
    rmSync(root, { recursive: true, force: true });
  }
});


test("stdin closed in the same tick as the run line: the CLI still waits for the job, then exits 0 after its result", { timeout: 120000 }, async () => {
  const root = tmpRoot(), c = new Cli(root);
  try {
    writeFileSync(join(root, "typemason.settings.json"), settings(
      "setTimeout(() => { require('fs').writeFileSync(process.argv[3], 'stub'); }, 2000)"));
    c.send(run("late", "compile", { font: "straight" }));
    c.end(); // no waiting for any output
    let resultSeenAtExit = false;
    const code = await Promise.race([
      c.exit.then((x) => { resultSeenAtExit = c.hasResult("late"); return x; }),
      sleep(100000).then(() => { throw new Error("CLI did not exit"); }),
    ]);
    assert.equal(code, 0, c.err);
    assert.ok(resultSeenAtExit, "the result was on stdout before the process exited");
    const items = c.items();
    const r = wellFormed(items, "late");
    assert.equal(r.ok, true, JSON.stringify(r.diagnostics));
    assert.ok(r.outputs.includes("build/straight/straight.ttf"));
    assert.ok(forJob(items, "late").some((x) => !isResult(x) && x.phase === "build"));
  } finally { c.kill(); rmSync(root, { recursive: true, force: true }); }
});
