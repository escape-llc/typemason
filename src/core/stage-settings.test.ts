// Independent tests for the `stages` settings key (issue #105, slice 1). Written from the issue contract (comments
// 7968574838 and 7968616185), SPEC.md section 14 "Settings: stages" and fixtures/stage-settings.json only; the
// implementation was not read. Expected values come from the fixture (the contract's words), never from running code.
//
// API chosen by these tests (the test author's proposal, see the step 1 report), all in src/core/settings.ts and
// re-exported by src/core/index.ts:
//   type StageName = "hint" | "subset" | "compress"
//   const stageNames: readonly StageName[]                       // ["hint","subset","compress"], pipeline order
//   const defaultStageCommands: Record<StageName, Record<string, string[]>>
//   function enabledStages(settings: Settings): StageName[]
//   Settings.stages: { hint?: StageConfig; subset?: StageConfig; compress?: StageConfig }   (always present)
// Diagnostics follow the existing settings ones: severity "error", doc "Settings", span.file = settings path,
// `path` dotted with bracketed indexes, `text` = the offending value as JSON.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defaultSettings, parseSettings, stageNames, enabledStages, defaultStageCommands } from "./settings.ts";
import * as core from "./index.ts";

const FILE = "typemason.settings.json";
interface Fx {
  defaultStageCommands: Record<string, Record<string, string[]>>;
  valid: { name: string; stages: Record<string, unknown> }[];
  unicodes: { valid: string[]; invalid: string[] };
  mustFail: { name: string; stages: unknown; path: string; value?: unknown; allowedKinds?: string[] }[];
  unknownKeys: { name: string; stages: Record<string, unknown>; key: string; under: string }[];
}
const fx: Fx = JSON.parse(readFileSync(fileURLToPath(new URL("../../fixtures/stage-settings.json", import.meta.url)), "utf8"));

const base = () => ({
  version: 1,
  defaultBackend: "fontc",
  backends: { fontc: { kind: "fontc", command: ["uvx", "--python", "3.12", "fontc"], output: "variable" } },
});
const withStages = (stages: unknown) => ({ ...base(), stages });
const parse = (v: unknown) => parseSettings(typeof v === "string" ? v : JSON.stringify(v), FILE);
const errors = (r: ReturnType<typeof parseSettings>) => r.diagnostics.filter((d) => d.severity === "error");
/** Drop an empty or absent `args` so "absent" and "[]" compare equal (the contract says absent means []). */
const norm = (stages: unknown): unknown => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(stages as Record<string, Record<string, unknown>>)) {
    const { args, ...rest } = v;
    out[k] = Array.isArray(args) && args.length === 0 || args === undefined ? rest : { ...rest, args };
  }
  return out;
};
const subsetWith = (unicodes: string) => withStages({ subset: { enabled: true, kind: "skera", command: ["skera"], unicodes } });

// ---- the fixture is not vacuous ----

test("fixture: every list is non-empty and covers all stages and kinds", () => {
  assert.ok(fx.valid.length >= 8);
  assert.ok(fx.mustFail.length >= 20);
  assert.ok(fx.unknownKeys.length >= 5);
  assert.ok(fx.unicodes.valid.length >= 8);
  assert.ok(fx.unicodes.invalid.length >= 20);
  assert.deepEqual(Object.keys(fx.defaultStageCommands), ["hint", "subset", "compress"]);
});

// ---- exports and defaults ----

test("stageNames is the pipeline order and is re-exported from the core index", () => {
  assert.deepEqual([...stageNames], ["hint", "subset", "compress"]);
  const c = core as Record<string, unknown>;
  assert.equal(c["stageNames"], stageNames);
  assert.equal(c["enabledStages"], enabledStages);
  assert.equal(c["defaultStageCommands"], defaultStageCommands);
});

test("defaultSettings.stages is {} and no stage is enabled by default", () => {
  assert.deepEqual(defaultSettings.stages, {});
  assert.deepEqual(enabledStages(defaultSettings), []);
});

test("defaultStageCommands holds the measured default command words for every stage and kind", () => {
  assert.deepEqual(defaultStageCommands, fx.defaultStageCommands);
  // spelled out here as well, from the contract text
  assert.deepEqual(defaultStageCommands.hint.ttfautohint, "uvx --python 3.12 --from ttfautohint-py python -m ttfautohint".split(" "));
  assert.deepEqual(defaultStageCommands.hint.tilvisan, ["tilvisan"]);
  assert.deepEqual(defaultStageCommands.subset.fonttools, "uvx --python 3.12 --from fonttools fonttools subset".split(" "));
  assert.deepEqual(defaultStageCommands.subset.skera, ["skera"]);
  assert.deepEqual(defaultStageCommands.compress.fonttools, ["uvx", "--python", "3.12", "--from", "fonttools[woff]", "fonttools", "ttLib.woff2", "compress"]);
  assert.deepEqual(defaultStageCommands.compress.ttf2woff2, ["ttf2woff2"]);
});

// ---- parseSettings: stages absent ----

test("parseSettings: a file without stages gives stages: {} and no diagnostics", () => {
  const r = parse(base());
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.settings.stages, {});
  assert.deepEqual(r.settings, { ...base(), stages: {} });
});

test("parseSettings: the default settings (stages {}) are themselves valid", () => {
  const r = parse(defaultSettings);
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.settings, defaultSettings);
});

// ---- parseSettings: valid stages ----

for (const c of fx.valid) {
  test(`parseSettings: valid stages: ${c.name}`, () => {
    const r = parse(withStages(c.stages));
    assert.deepEqual(r.diagnostics, [], c.name);
    assert.deepEqual(norm(r.settings.stages), norm(c.stages));
    assert.deepEqual(Object.keys(r.settings.stages).sort(), Object.keys(c.stages).sort());
  });
}

test("parseSettings: values are kept as written (command, args, unicodes, quality)", () => {
  const st = { subset: { enabled: true, kind: "fonttools", command: ["a b", "c"], args: ["--x=1"], unicodes: "20-7e,a0-ff,2019" } };
  const r = parse(withStages(st));
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.settings.stages.subset, st.subset);
  const q = parse(withStages({ compress: { enabled: true, kind: "ttf2woff2", command: ["c"], quality: 0 } }));
  assert.equal(q.settings.stages.compress?.quality, 0);
});

test("parseSettings: stages does not disturb the back-ends", () => {
  const r = parse(withStages(fx.valid[0].stages));
  assert.deepEqual(r.settings.backends, base().backends);
  assert.equal(r.settings.defaultBackend, "fontc");
  assert.equal(r.settings.version, 1);
});

// ---- parseSettings: must-fail ----

for (const c of fx.mustFail) {
  test(`parseSettings: must fail: ${c.name}`, () => {
    const r = parse(withStages(c.stages));
    const at = errors(r).filter((d) => d.path === c.path);
    assert.ok(at.length >= 1, `expected an error at ${c.path}; got ${JSON.stringify(r.diagnostics.map((d) => d.path))}`);
    for (const d of at) {
      assert.equal(d.doc, "Settings");
      assert.equal(d.span.file, FILE);
      assert.ok(d.message.length > 0);
      if ("value" in c) assert.equal(d.text, JSON.stringify(c.value), `offending value of ${c.path}`);
      for (const k of c.allowedKinds ?? []) assert.ok(d.message.includes(k), `message lists allowed kind ${k}: ${d.message}`);
    }
    assert.deepEqual(r.settings, defaultSettings, "on error settings is defaultSettings");
  });
}

for (const c of fx.unknownKeys) {
  test(`parseSettings: unknown key is an error naming it: ${c.name}`, () => {
    const r = parse(withStages(c.stages));
    const named = errors(r).filter((d) => (d.path === `${c.under}.${c.key}` || d.path === c.under) && `${d.path} ${d.text} ${d.message}`.includes(c.key));
    assert.ok(named.length >= 1, `expected an error under ${c.under} naming ${c.key}; got ${JSON.stringify(r.diagnostics.map((d) => [d.path, d.message]))}`);
    assert.deepEqual(r.settings, defaultSettings);
  });
}

test("parseSettings: a disabled stage is validated like an enabled one (same input, only enabled differs)", () => {
  for (const c of fx.mustFail.filter((m) => typeof m.stages === "object" && m.stages !== null && !Array.isArray(m.stages))) {
    const flipped = JSON.parse(JSON.stringify(c.stages)) as Record<string, Record<string, unknown>>;
    for (const s of Object.values(flipped)) if (s && typeof s === "object" && s["enabled"] === true) s["enabled"] = false;
    const r = parse(withStages(flipped));
    assert.ok(errors(r).some((d) => d.path === c.path), `still an error at ${c.path} when disabled (${c.name})`);
  }
});

test("parseSettings: all problems are reported together, across stages and keys", () => {
  const r = parse(withStages({
    hint: { enabled: "yes", kind: "skera", command: [""] },
    subset: { enabled: true, kind: "skera", command: ["skera"], unicodes: "7e-20", quality: 3 },
    compress: { enabled: true, kind: "fonttools", command: ["f"], quality: 5 },
  }));
  const paths = errors(r).map((d) => d.path);
  for (const p of ["stages.hint.enabled", "stages.hint.kind", "stages.hint.command[0]", "stages.subset.unicodes", "stages.compress.quality"]) {
    assert.ok(paths.includes(p), `${p} reported; got ${JSON.stringify(paths)}`);
  }
  assert.ok(errors(r).some((d) => d.path.startsWith("stages.subset") && `${d.path} ${d.message}`.includes("quality")), "unknown quality on subset reported");
  assert.deepEqual(r.settings, defaultSettings);
});

test("parseSettings: a stage problem and a back-end problem are both reported", () => {
  const v = { ...withStages({ hint: { enabled: true, kind: "nope", command: ["a"] } }), defaultBackend: "missing" };
  const r = parse(v);
  assert.ok(errors(r).some((d) => d.path === "stages.hint.kind"));
  assert.ok(errors(r).length >= 2, "the back-end problem is not lost");
  assert.deepEqual(r.settings, defaultSettings);
});

// ---- unicodes grammar (ruling 4) ----

test("unicodes: valid strings are accepted and passed through unchanged", () => {
  assert.ok(fx.unicodes.valid.length > 0);
  for (const u of fx.unicodes.valid) {
    const r = parse(subsetWith(u));
    assert.deepEqual(r.diagnostics, [], `accepted: ${JSON.stringify(u)}`);
    assert.equal(r.settings.stages.subset?.unicodes, u);
  }
});

test("unicodes: invalid strings are errors at stages.subset.unicodes carrying the string as JSON", () => {
  assert.ok(fx.unicodes.invalid.length > 0);
  for (const u of fx.unicodes.invalid) {
    const r = parse(subsetWith(u));
    const at = errors(r).filter((d) => d.path === "stages.subset.unicodes");
    assert.ok(at.length >= 1, `rejected: ${JSON.stringify(u)}`);
    assert.equal(at[0].text, JSON.stringify(u));
    assert.deepEqual(r.settings, defaultSettings);
  }
});

test("unicodes: the codespace edge is exactly 10ffff", () => {
  assert.deepEqual(parse(subsetWith("10ffff")).diagnostics, []);
  assert.deepEqual(parse(subsetWith("0")).diagnostics, []);
  assert.ok(errors(parse(subsetWith("110000"))).length >= 1);
  assert.ok(errors(parse(subsetWith("10ffff-110000"))).length >= 1);
  assert.deepEqual(parse(subsetWith("20-20")).diagnostics, [], "lo == hi is allowed");
  assert.ok(errors(parse(subsetWith("21-20"))).length >= 1, "lo > hi is not");
});

// ---- enabledStages ----

const flagged = (h: boolean, s: boolean, c: boolean, order: ("hint" | "subset" | "compress")[] = ["hint", "subset", "compress"]) => {
  const all = {
    hint: { enabled: h, kind: "ttfautohint", command: ["a"] },
    subset: { enabled: s, kind: "skera", command: ["b"], unicodes: "20-7e" },
    compress: { enabled: c, kind: "ttf2woff2", command: ["c"] },
  };
  const stages: Record<string, unknown> = {};
  for (const k of order) stages[k] = all[k];
  return parse(withStages(stages));
};

test("enabledStages: all 8 combinations of the three enabled flags, in pipeline order", () => {
  let n = 0;
  for (const h of [false, true]) for (const s of [false, true]) for (const c of [false, true]) {
    const want = [h && "hint", s && "subset", c && "compress"].filter((x): x is "hint" | "subset" | "compress" => x !== false);
    const r = flagged(h, s, c);
    assert.deepEqual(r.diagnostics, []);
    assert.deepEqual(enabledStages(r.settings), want, `flags ${h} ${s} ${c}`);
    n++;
  }
  assert.equal(n, 8);
});

test("enabledStages: file key order never matters", () => {
  const orders: ("hint" | "subset" | "compress")[][] = [
    ["compress", "subset", "hint"], ["subset", "hint", "compress"], ["compress", "hint", "subset"], ["subset", "compress", "hint"], ["hint", "compress", "subset"],
  ];
  for (const o of orders) {
    const r = flagged(true, true, true, o);
    assert.deepEqual(r.diagnostics, []);
    assert.deepEqual(enabledStages(r.settings), ["hint", "subset", "compress"], o.join(","));
  }
  assert.deepEqual(enabledStages(flagged(true, false, true, ["compress", "hint", "subset"]).settings), ["hint", "compress"]);
});

test("enabledStages: absent stages are not enabled; {} gives []", () => {
  const only = parse(withStages({ subset: { enabled: true, kind: "skera", command: ["b"], unicodes: "20" } }));
  assert.deepEqual(only.diagnostics, []);
  assert.deepEqual(enabledStages(only.settings), ["subset"]);
  assert.deepEqual(enabledStages(parse(withStages({})).settings), []);
  assert.deepEqual(enabledStages(parse(base()).settings), []);
});

test("enabledStages: depends only on the parsed settings (same input twice, equal output)", () => {
  const r = flagged(true, false, true);
  assert.deepEqual(enabledStages(r.settings), enabledStages(r.settings));
});
