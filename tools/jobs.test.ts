// Independent tests for the Node job handlers (issue #84). Written from the issue's contract only; tools/jobs.ts did not exist.
// Assumed API: nodeJobHandlers(root) -> Record<"check" | "export" | "compile", JobHandler>, run through createJobRunner.
// Args assumed: compile/export accept optional `font`. No real fontc is needed: a settings file selects a back-end whose
// command is node itself (same idea as tools/compile.test.ts injecting a command), so the build phase is real but offline.
import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createJobRunner, type JobEvent, type JobResult } from "../src/core/jobs.ts";
import { nodeJobHandlers } from "./jobs.ts";

type Item = JobEvent | JobResult;
const isResult = (x: Item): x is JobResult => "ok" in x;
const src = fileURLToPath(new URL("..", import.meta.url));
const tmpRoot = () => { const r = mkdtempSync(join(tmpdir(), "jobs-")); cpSync(join(src, "foundry"), join(r, "foundry"), { recursive: true }); return r; };
const runJob = async (root: string, kind: string, args: Record<string, unknown> = {}) => {
  const items: Item[] = [];
  for await (const x of createJobRunner(nodeJobHandlers(root)).run({ id: "t", kind, args })) items.push(x);
  const events = items.filter((x) => !isResult(x)) as JobEvent[];
  const results = items.filter(isResult) as JobResult[];
  return { items, events, results, result: results[0]! };
};
const phasesInOrder = (events: JobEvent[]) => events.map((e) => e.phase).filter((p, i, a) => i === 0 || p !== a[i - 1]);
/** A back-end that "builds" by writing a stub ttf at the --output-file path: node -e <code> <designspace> --output-file <ttf>. */
const stubBackend = () => JSON.stringify({ version: 1, defaultBackend: "stub", backends: { stub: { kind: "fontc", output: "variable",
  command: [process.execPath, "-e", "require('fs').writeFileSync(process.argv[3], 'stub')"] } } });
const quiet = async <T>(f: () => Promise<T>): Promise<T> => { const l = console.log; console.log = () => {}; try { return await f(); } finally { console.log = l; } };
const breakFoundry = (root: string) => {
  const p = join(root, "foundry/fonts/straight.yaml");
  writeFileSync(p, readFileSync(p, "utf8").replace("glyphs: [.notdef,", "glyphs: [no_such_glyph_zzz, .notdef,"));
};
const relOk = (root: string, outs: string[]) => {
  assert.ok(outs.length > 0);
  assert.deepEqual(outs, [...outs].sort());
  for (const o of outs) { assert.ok(!o.startsWith("/") && !/^[A-Za-z]:/.test(o) && !o.includes("\\") && !o.includes(".."), `not workspace-relative: ${o}`); assert.ok(existsSync(join(root, o)), `missing on disk: ${o}`); }
};

test("nodeJobHandlers has the three kinds", () => {
  assert.deepEqual(Object.keys(nodeJobHandlers("x")).sort(), ["check", "compile", "export"]);
});

test("check job on the sample foundry: ok, a check phase, seq in order, one result last, no outputs written", async () => {
  const root = tmpRoot();
  try {
    const j = await runJob(root, "check");
    assert.equal(j.result.ok, true, JSON.stringify(j.result.diagnostics));
    assert.deepEqual(j.result.diagnostics.filter((d) => d.severity === "error"), []);
    assert.equal(j.results.length, 1);
    assert.ok(isResult(j.items[j.items.length - 1]!));
    assert.ok(j.events.some((e) => e.phase === "check"));
    assert.deepEqual(j.events.map((e) => e.seq), j.events.map((_, i) => i));
    assert.deepEqual(j.result.outputs, []);
    assert.ok(!existsSync(join(root, "build")), "check writes nothing");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("check job on a broken foundry: ok:false and an error diagnostic naming the file", async () => {
  const root = tmpRoot();
  try {
    breakFoundry(root);
    const j = await runJob(root, "check");
    assert.equal(j.result.ok, false);
    const errs = j.result.diagnostics.filter((d) => d.severity === "error");
    assert.ok(errs.length > 0);
    assert.ok(errs.some((d) => /straight\.yaml/.test(d.span.file)), JSON.stringify(errs.map((d) => d.span.file)));
    assert.ok(errs.every((d) => d.message.length > 0));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("export job: phases include check then export, outputs are relative, sorted, exist, and include designspace and a UFO", async () => {
  const root = tmpRoot();
  try {
    const j = await quiet(() => runJob(root, "export", { font: "straight" }));
    assert.equal(j.result.ok, true, JSON.stringify(j.result.diagnostics));
    const ph = phasesInOrder(j.events);
    assert.ok(ph.indexOf("check") >= 0 && ph.indexOf("export") > ph.indexOf("check"), ph.join(","));
    assert.ok(!ph.includes("build") && !ph.includes("proof"));
    relOk(root, j.result.outputs);
    assert.ok(j.result.outputs.some((o) => o.endsWith("straight.designspace")));
    assert.ok(j.result.outputs.some((o) => /\.ufo\//.test(o)));
    assert.ok(j.result.outputs.every((o) => o.startsWith("build/straight/")), "only the requested font");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("export job without a font exports every Font", async () => {
  const root = tmpRoot();
  try {
    const j = await quiet(() => runJob(root, "export"));
    assert.equal(j.result.ok, true);
    relOk(root, j.result.outputs);
    for (const f of ["straight", "round"]) assert.ok(j.result.outputs.some((o) => o.startsWith(`build/${f}/`)), f);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("export job on a broken foundry: ok:false, diagnostic names the file, nothing is exported for it", async () => {
  const root = tmpRoot();
  try {
    breakFoundry(root);
    const j = await quiet(() => runJob(root, "export", { font: "straight" }));
    assert.equal(j.result.ok, false);
    assert.ok(j.result.diagnostics.some((d) => d.severity === "error" && /straight/.test(d.span.file + d.message)));
    assert.ok(!j.result.outputs.some((o) => o.endsWith(".designspace")));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("compile job: phases check, export, build, proof in that order; outputs include the ttf, designspace and proof pages", async () => {
  const root = tmpRoot();
  try {
    writeFileSync(join(root, "typemason.settings.json"), stubBackend());
    const j = await quiet(() => runJob(root, "compile", { font: "straight" }));
    assert.equal(j.result.ok, true, JSON.stringify(j.result.diagnostics) + JSON.stringify(j.events.slice(-3)));
    assert.deepEqual(phasesInOrder(j.events).filter((p) => ["check", "export", "build", "proof"].includes(p)), ["check", "export", "build", "proof"]);
    assert.deepEqual(j.events.map((e) => e.seq), j.events.map((_, i) => i));
    const ps = j.events.map((e) => e.progress).filter((p): p is number => p !== undefined);
    for (let i = 0; i < ps.length; i++) { assert.ok(ps[i]! >= 0 && ps[i]! <= 1); if (i) assert.ok(ps[i]! >= ps[i - 1]!); }
    relOk(root, j.result.outputs);
    assert.ok(j.result.outputs.includes("build/straight/straight.ttf"));
    assert.ok(j.result.outputs.includes("build/straight/straight.designspace"));
    assert.ok(j.result.outputs.some((o) => o.endsWith("index.html")), "proof pages");
    assert.equal(readFileSync(join(root, "build/straight/straight.ttf"), "utf8"), "stub");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("compile job: a back-end that fails gives ok:false, a diagnostic naming the font, no ttf in outputs", async () => {
  const root = tmpRoot();
  try {
    writeFileSync(join(root, "typemason.settings.json"), JSON.stringify({ version: 1, defaultBackend: "bad", backends: { bad: { kind: "fontc", output: "variable", command: [process.execPath, "-e", "process.exit(3)"] } } }));
    const j = await quiet(() => runJob(root, "compile", { font: "straight" }));
    assert.equal(j.result.ok, false);
    assert.ok(j.result.diagnostics.some((d) => d.severity === "error" && /straight/.test(d.message)), JSON.stringify(j.result.diagnostics));
    assert.ok(!j.result.outputs.some((o) => o.endsWith(".ttf")));
    assert.equal(j.results.length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("compile job on a broken foundry: ok:false, diagnostic names the file, no build phase runs", async () => {
  const root = tmpRoot();
  try {
    writeFileSync(join(root, "typemason.settings.json"), stubBackend());
    breakFoundry(root);
    const j = await quiet(() => runJob(root, "compile", { font: "straight" }));
    assert.equal(j.result.ok, false);
    assert.ok(j.result.diagnostics.some((d) => d.severity === "error" && /straight/.test(d.span.file + d.message)));
    assert.ok(!j.events.some((e) => e.phase === "build"));
    assert.ok(!existsSync(join(root, "build/straight/straight.ttf")));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("a bad settings file is reported as a diagnostic, not an exception", async () => {
  const root = tmpRoot();
  try {
    writeFileSync(join(root, "typemason.settings.json"), "{ not json");
    const j = await quiet(() => runJob(root, "compile", { font: "straight" }));
    assert.equal(j.result.ok, false);
    assert.ok(j.result.diagnostics.length > 0 || j.events.length > 0);
    assert.match(JSON.stringify(j.items), /settings/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("an unknown font name is ok:false with a message naming it (errors are diagnostics, not exceptions)", async () => {
  const root = tmpRoot();
  try {
    const j = await quiet(() => runJob(root, "export", { font: "nosuchfont" }));
    assert.equal(j.result.ok, false);
    assert.match(JSON.stringify(j.items), /nosuchfont/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("node job results are plain JSON", async () => {
  const root = tmpRoot();
  try {
    breakFoundry(root);
    const j = await runJob(root, "check");
    assert.deepEqual(JSON.parse(JSON.stringify(j.items)), j.items);
  } finally { rmSync(root, { recursive: true, force: true }); }
});


test("compile job: back-end output lines become phase \"log\" events with no progress, during the build phase", async () => {
  const root = tmpRoot();
  try {
    writeFileSync(join(root, "typemason.settings.json"), JSON.stringify({ version: 1, defaultBackend: "talk", backends: { talk: { kind: "fontc", output: "variable",
      command: [process.execPath, "-e", "console.log('hello-out'); console.error('hello-err'); require('fs').writeFileSync(process.argv[3], 'stub')"] } } }));
    const j = await quiet(() => runJob(root, "compile", { font: "straight" }));
    assert.equal(j.result.ok, true, JSON.stringify(j.result.diagnostics));
    const logs = j.events.filter((e) => e.phase === "log");
    for (const want of ["hello-out", "hello-err"]) {
      const hit = logs.filter((e) => e.message === want);
      assert.equal(hit.length, 1, want);
      assert.equal(hit[0]!.progress, undefined);
    }
    assert.deepEqual(j.events.map((e) => e.seq), j.events.map((_, i) => i));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("cancel while the back-end is running kills the child and ends the job cancelled, promptly", { timeout: 60000 }, async () => {
  const root = tmpRoot();
  const pidFile = join(root, "child.pid");
  let pid = 0;
  try {
    writeFileSync(join(root, "typemason.settings.json"), JSON.stringify({ version: 1, defaultBackend: "slow", backends: { slow: { kind: "fontc", output: "variable",
      command: [process.execPath, "-e", `require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 120000)`] } } }));
    const runner = createJobRunner(nodeJobHandlers(root));
    const items: Item[] = [];
    const done = quiet(async () => { for await (const x of runner.run({ id: "s", kind: "compile", args: { font: "straight" } })) items.push(x); });
    const t0 = Date.now();
    while (!(existsSync(pidFile) && readFileSync(pidFile, "utf8").length > 0)) {
      if (Date.now() - t0 > 40000) throw new Error("the fake back-end never started");
      await new Promise((r) => setTimeout(r, 25));
    }
    pid = Number(readFileSync(pidFile, "utf8"));
    assert.equal(runner.cancel("s"), true);
    const t1 = Date.now();
    await Promise.race([done, new Promise((_, rej) => setTimeout(() => rej(new Error("the job did not end within 10s of the cancel")), 10000))]);
    assert.ok(Date.now() - t1 < 10000);
    const result = items[items.length - 1] as JobResult;
    assert.ok(isResult(result));
    assert.equal(result.cancelled, true);
    assert.equal(result.ok, false);
    const t2 = Date.now();
    const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    while (alive() && Date.now() - t2 < 5000) await new Promise((r) => setTimeout(r, 25));
    assert.equal(alive(), false, "the child process is gone");
  } finally {
    if (pid) { try { process.kill(pid); } catch { /* already gone */ } }
    rmSync(root, { recursive: true, force: true });
  }
});
