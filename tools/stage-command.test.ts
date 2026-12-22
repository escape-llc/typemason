// Independent tests for stageCommand (issue #105, slice 1). Written from the issue contract (comments 7968574838 and
// 7968616185), SPEC.md section 14 and fixtures/stage-settings.json only; the implementation was not read.
// Expected argv come from the fixture's `argv` table, which is the contract's table written out by hand.
//
// API chosen by these tests: tools/settings-backend.ts exports
//   stageCommand(stage: StageName, config: StageConfig, input: string, output: string): string[]
// where `config` is the stage object as parsed. These tests cast their inputs so they do not depend on the type names.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stageCommand } from "./settings-backend.ts";

type Args = Parameters<typeof stageCommand>;
interface Row { name: string; stage: string; config: Record<string, unknown>; input: string; output: string; expected: string[] }
const rows: Row[] = JSON.parse(readFileSync(fileURLToPath(new URL("../fixtures/stage-settings.json", import.meta.url)), "utf8")).argv;
const call = (stage: string, config: Record<string, unknown>, input: string, output: string) =>
  stageCommand(stage as Args[0], config as unknown as Args[1], input, output);

test("fixture: argv rows cover every stage and kind, with and without args and quality", () => {
  assert.ok(rows.length >= 15);
  const kinds = new Set(rows.map((r) => `${r.stage}/${r.config["kind"]}`));
  for (const k of ["hint/ttfautohint", "hint/tilvisan", "subset/fonttools", "subset/skera", "compress/fonttools", "compress/ttf2woff2"]) assert.ok(kinds.has(k), k);
  assert.ok(rows.some((r) => Array.isArray(r.config["args"]) && (r.config["args"] as unknown[]).length > 0));
  assert.ok(rows.some((r) => !("args" in r.config)));
  assert.ok(rows.some((r) => r.config["quality"] === 0));
  assert.ok(rows.some((r) => typeof r.config["quality"] === "number" && r.config["quality"] > 0));
  assert.ok(rows.some((r) => r.stage === "compress" && r.config["kind"] === "ttf2woff2" && !("quality" in r.config)));
});

for (const r of rows) {
  test(`stageCommand: ${r.name}`, () => {
    assert.deepEqual(call(r.stage, r.config, r.input, r.output), r.expected);
  });
}

test("stageCommand: the result starts with command then args, in that order, for every row", () => {
  for (const r of rows) {
    const got = call(r.stage, r.config, r.input, r.output);
    const lead = [...(r.config["command"] as string[]), ...((r.config["args"] as string[] | undefined) ?? [])];
    assert.deepEqual(got.slice(0, lead.length), lead, r.name);
  }
});

test("stageCommand: flags are never joined to their values (except subset fonttools' two = flags)", () => {
  for (const r of rows) {
    const got = call(r.stage, r.config, r.input, r.output);
    const tail = got.slice(((r.config["command"] as string[]).length) + ((r.config["args"] as string[] | undefined)?.length ?? 0));
    if (r.config["kind"] === "ttf2woff2" && r.stage === "compress") {
      assert.ok(tail.includes("-o")); // -o and its value are two words
      assert.ok(!tail.some((w) => /^-[oq]./.test(w)), `-o/-q not joined in ${r.name}`);
    }
    if (r.config["kind"] === "skera") {
      for (const f of ["-p", "-u", "-o"]) assert.ok(tail.includes(f), `${f} standalone in ${r.name}`);
    }
    if (r.stage === "compress" && r.config["kind"] === "fonttools") assert.equal(tail[0], "-o");
  }
});

test("stageCommand: ttf2woff2 puts -q N after IN -o OUT, as two words, and only when quality is set (0 counts as set)", () => {
  const cfg = { enabled: true, kind: "ttf2woff2", command: ["x"] };
  assert.deepEqual(call("compress", cfg, "i", "o"), ["x", "i", "-o", "o"]);
  assert.deepEqual(call("compress", { ...cfg, quality: 0 }, "i", "o"), ["x", "i", "-o", "o", "-q", "0"]);
  assert.deepEqual(call("compress", { ...cfg, quality: 11 }, "i", "o"), ["x", "i", "-o", "o", "-q", "11"]);
});

test("stageCommand: deterministic, and it does not change its inputs", () => {
  for (const r of rows) {
    const before = JSON.stringify(r.config);
    const a = call(r.stage, r.config, r.input, r.output);
    const b = call(r.stage, r.config, r.input, r.output);
    assert.deepEqual(a, b, r.name);
    assert.equal(JSON.stringify(r.config), before, "config unchanged");
  }
});

test("stageCommand: the value of unicodes and quality is passed on unchanged", () => {
  const u = "20-7e,a0-ff,2019,10ffff";
  assert.ok(call("subset", { enabled: true, kind: "fonttools", command: ["f"], unicodes: u }, "i", "o").includes(`--unicodes=${u}`));
  assert.ok(call("subset", { enabled: true, kind: "skera", command: ["s"], unicodes: u }, "i", "o").includes(u));
});

test("stageCommand: an unknown stage throws, naming it", () => {
  assert.throws(() => call("audit", { enabled: true, kind: "fonttools", command: ["x"] }, "i", "o"), /audit/);
  assert.throws(() => call("", { enabled: true, kind: "fonttools", command: ["x"] }, "i", "o"));
});

test("stageCommand: a kind that does not belong to the stage throws, naming the kind and listing the allowed kinds", () => {
  const cases: [string, string, string[]][] = [
    ["hint", "skera", ["ttfautohint", "tilvisan"]],
    ["hint", "fonttools", ["ttfautohint", "tilvisan"]],
    ["subset", "ttf2woff2", ["fonttools", "skera"]],
    ["subset", "tilvisan", ["fonttools", "skera"]],
    ["compress", "ttfautohint", ["fonttools", "ttf2woff2"]],
    ["compress", "skera", ["fonttools", "ttf2woff2"]],
    ["compress", "nope", ["fonttools", "ttf2woff2"]],
  ];
  for (const [stage, kind, allowed] of cases) {
    let msg = "";
    try { call(stage, { enabled: true, kind, command: ["x"], unicodes: "20" }, "i", "o"); } catch (e) { msg = (e as Error).message; }
    assert.ok(msg.length > 0, `${stage}/${kind} throws`);
    assert.ok(msg.includes(kind), `${stage}/${kind}: names the kind: ${msg}`);
    for (const k of allowed) assert.ok(msg.includes(k), `${stage}/${kind}: lists ${k}: ${msg}`);
  }
});

test("stageCommand: subset without unicodes throws, naming unicodes (both kinds)", () => {
  for (const kind of ["fonttools", "skera"]) {
    assert.throws(() => call("subset", { enabled: true, kind, command: ["x"] }, "i", "o"), /unicodes/, kind);
  }
});

test("stageCommand: hint and compress do not need unicodes", () => {
  assert.doesNotThrow(() => call("hint", { enabled: true, kind: "tilvisan", command: ["x"] }, "i", "o"));
  assert.doesNotThrow(() => call("compress", { enabled: true, kind: "fonttools", command: ["x"] }, "i", "o"));
});
