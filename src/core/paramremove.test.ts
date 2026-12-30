// Independent tests for issue #161 (Use default: remove a param from an instance's `with`), laws PR01 to PR06, from the contract's "C1. Core".
// Written without any implementation (planParamRemove does not exist yet). Expected texts are the contract's own examples and hand edits of the
// real foundry files (foundry/glyphs/j.yaml, foundry/glyphs/C_.yaml), never output of the code under test.
//
// API as the tests expect it (contract C1):
//   planParamRemove(source, glyph, instance, param) -> { ok: true; source: string } | { ok: false; errors: string[] }
//   exported from ./index.ts (so also from @core).
//
// READINGS (choices the contract leaves open):
//  R1 (PR05) "errors naming the glyph, instance and param" is read as every error string containing all three. The unknown-glyph error
//     says "not found in this document" (the planKnotEdit wording, as in planParamEdit's PE06). For the empty param name only glyph and instance are checked.
//  R2 (PR02) "No other line changes" is read byte-exactly: the result is the source with exactly the entry's lines (each with its line break) cut out.
//  R3 (PR03) Removing the only `with` key of a flow instance whose `with` is first, in the middle or last: the key and one separating comma with its spacing go.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as core from "./index.ts";

type Result = { ok: true; source: string } | { ok: false; errors: string[] };
const remove = (source: string, glyph: string, instance: string, param: string): Result =>
  (core as unknown as { planParamRemove: (...a: string[]) => Result }).planParamRemove(source, glyph, instance, param);
const edit = (source: string, glyph: string, instance: string, param: string, text: string): Result =>
  (core as unknown as { planParamEdit: (...a: string[]) => Result }).planParamEdit(source, glyph, instance, param, text);

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (name: string): string => {
  const text = readFileSync(join(ROOT, "foundry", "glyphs", name), "utf8");
  assert.ok(text.length > 0, `vacuous: ${name} is empty`);
  return text;
};
const J = read("j.yaml");
const C = read("C_.yaml");

const okSource = (r: Result): string => {
  assert.ok(r.ok, r.ok ? "" : `expected ok, got errors: ${r.errors.join(" | ")}`);
  return (r as { source: string }).source;
};
const once = (text: string, part: string): void => assert.equal(text.split(part).length, 2, `fixture check: ${JSON.stringify(part)} must occur exactly once`);
const replaceOnce = (text: string, from: string, to: string): string => { once(text, from); return text.replace(from, to); };
type Use = { id: string; part: string; with?: Record<string, unknown>; [k: string]: unknown };
const uses = (text: string): Use[] => (parse(text) as { spec: { use: Use[] } }).spec.use;
const lines = (text: string): string[] => text.split(/\r?\n/);

const glyph = (useLines: string[]): string =>
  ["apiVersion: typemason/v1alpha1", "kind: Glyph", "metadata: { name: T }", "spec:", "  use:", ...useLines, "  spacing: { left: open, right: open }", ""].join("\n");

// Flow instances
const FLOW3 = glyph(["    - { id: x, part: p, with: { a: stem / 2, b: r + 1, c: hairline }, at: [0, 0] }"]);
const WITH_FIRST = glyph(["    - { with: { a: y }, id: x, part: p, at: [0, 0] }"]);
const WITH_MID = glyph(["    - { id: x, part: p, with: { a: y }, at: [0, 0] }"]);
const WITH_LAST = glyph(["    - { id: x, part: p, at: [0, 0], with: { a: y } }"]);
// Block instances
const BLOCK = glyph([
  "    - id: bar", "      part: crossbar", "      with:", "        length: 0.5 * x_height", "        weight: stem", "        tail: hairline",
  "      at: [0, 0]",
  "    - id: tail", "      part: stem", "      with:", "        height: x_height", "      at: [20, 0]",
  "    - id: last", "      part: stem", "      at: [30, 0]", "      with:", "        height: x_height",
]);
// A block `with` that holds a nested list between two scalars
const MIXED = glyph([
  "    - id: body", "      part: spline", "      with:", "        weight: stem", "        knots:",
  "          - { name: a, at: [0, 0], dir: 0, width: 10 }", "          - { name: b, at: [5, 5], dir: 90, width: 10 }",
  "        tension: 0.5", "      at: [0, 0]",
]);

describe("PR01: a flow `with` that keeps other entries loses the entry and one comma, nothing else", () => {
  it("middle entry", () => {
    assert.equal(okSource(remove(FLOW3, "T", "x", "b")), replaceOnce(FLOW3, "{ a: stem / 2, b: r + 1, c: hairline }", "{ a: stem / 2, c: hairline }"));
  });
  it("first entry", () => {
    assert.equal(okSource(remove(FLOW3, "T", "x", "a")), replaceOnce(FLOW3, "{ a: stem / 2, b: r + 1, c: hairline }", "{ b: r + 1, c: hairline }"));
  });
  it("last entry", () => {
    assert.equal(okSource(remove(FLOW3, "T", "x", "c")), replaceOnce(FLOW3, "{ a: stem / 2, b: r + 1, c: hairline }", "{ a: stem / 2, b: r + 1 }"));
  });
  it("j hook without radius: the contract's line 9, the rest of the file byte-identical", () => {
    const got = okSource(remove(J, "j", "hook", "radius"));
    const want = replaceOnce(J, "+ overshoot, radius: r + stem / 2 }", "+ overshoot }");
    assert.equal(lines(got)[8], "    - { id: hook, part: hook, with: { length: x_height - descender - r - stem / 2 - hairline / 2 + overshoot }, at: [r + stem / 2, x_height] }");
    assert.equal(got, want);
    assert.deepEqual(uses(got)[0]!.with, { length: uses(J)[0]!.with!["length"] });
  });
  it("j hook without length (the first entry): radius stays, the rest of the file is identical", () => {
    const got = okSource(remove(J, "j", "hook", "length"));
    assert.equal(got, replaceOnce(J, "length: x_height - descender - r - stem / 2 - hairline / 2 + overshoot, radius", "radius"));
  });
  it("removing every entry in turn leaves the others parsed unchanged", () => {
    for (const p of ["a", "b", "c"]) {
      const w = uses(okSource(remove(FLOW3, "T", "x", p)))[0]!.with!;
      const all = uses(FLOW3)[0]!.with!;
      assert.deepEqual(w, Object.fromEntries(Object.entries(all).filter(([k]) => k !== p)));
    }
  });
});

describe("PR02: a block `with` that keeps other entries loses the entry's own line(s), nothing else", () => {
  it("first, middle and last scalar entry", () => {
    assert.equal(okSource(remove(BLOCK, "T", "bar", "length")), replaceOnce(BLOCK, "        length: 0.5 * x_height\n", ""));
    assert.equal(okSource(remove(BLOCK, "T", "bar", "weight")), replaceOnce(BLOCK, "        weight: stem\n", ""));
    assert.equal(okSource(remove(BLOCK, "T", "bar", "tail")), replaceOnce(BLOCK, "        tail: hairline\n", ""));
  });
  it("next to a nested list: the neighbours and the list stay, byte for byte", () => {
    assert.equal(okSource(remove(MIXED, "T", "body", "weight")), replaceOnce(MIXED, "        weight: stem\n", ""));
    assert.equal(okSource(remove(MIXED, "T", "body", "tension")), replaceOnce(MIXED, "        tension: 0.5\n", ""));
    const w = uses(okSource(remove(MIXED, "T", "body", "tension")))[0]!.with!;
    assert.deepEqual(w["knots"], uses(MIXED)[0]!.with!["knots"]);
    assert.equal(w["weight"], "stem");
  });
});

describe("PR03: removing the last entry deletes the whole `with` key (never `with: {}`)", () => {
  const check = (src: string, got: string, id: string) => {
    const before = uses(src), after = uses(got);
    assert.equal(after.length, before.length);
    for (let i = 0; i < before.length; i++) {
      if (before[i]!.id !== id) { assert.deepEqual(after[i], before[i]); continue; }
      assert.equal("with" in after[i]!, false, "no `with` key at all");
      const { with: _w, ...rest } = before[i]!;
      assert.deepEqual(after[i], rest);
    }
    assert.equal(/with:\s*\{\s*\}/.test(got), false, "no empty with");
  };
  it("flow, `with` in the middle: the contract's example", () => {
    const got = okSource(remove(WITH_MID, "T", "x", "a"));
    assert.equal(got, replaceOnce(WITH_MID, "{ id: x, part: p, with: { a: y }, at: [0, 0] }", "{ id: x, part: p, at: [0, 0] }"));
    check(WITH_MID, got, "x");
  });
  it("flow, `with` first", () => {
    const got = okSource(remove(WITH_FIRST, "T", "x", "a"));
    assert.equal(got, replaceOnce(WITH_FIRST, "{ with: { a: y }, id: x, part: p, at: [0, 0] }", "{ id: x, part: p, at: [0, 0] }"));
    check(WITH_FIRST, got, "x");
  });
  it("flow, `with` last", () => {
    const got = okSource(remove(WITH_LAST, "T", "x", "a"));
    assert.equal(got, replaceOnce(WITH_LAST, "{ id: x, part: p, at: [0, 0], with: { a: y } }", "{ id: x, part: p, at: [0, 0] }"));
    check(WITH_LAST, got, "x");
  });
  it("flow, the part after the removal is a valid document with the other instances untouched (j after adding turn to hook then removing all)", () => {
    const a = okSource(remove(J, "j", "hook", "radius"));
    const b = okSource(remove(a, "j", "hook", "length"));
    assert.equal(b, replaceOnce(J, "with: { length: x_height - descender - r - stem / 2 - hairline / 2 + overshoot, radius: r + stem / 2 }, ", ""));
    check(J, b, "hook");
  });
  it("block, `with` before another key: the `with:` line and its entry line go", () => {
    const got = okSource(remove(BLOCK, "T", "tail", "height"));
    assert.equal(got, replaceOnce(BLOCK, "      with:\n        height: x_height\n      at: [20, 0]\n", "      at: [20, 0]\n"));
    check(BLOCK, got, "tail");
  });
  it("block, `with` the last key of the last instance", () => {
    const got = okSource(remove(BLOCK, "T", "last", "height"));
    assert.equal(got, replaceOnce(BLOCK, "      at: [30, 0]\n      with:\n        height: x_height\n", "      at: [30, 0]\n"));
    check(BLOCK, got, "last");
  });
  it("C body (only entry is knots): removing a param it does not set changes nothing", () => {
    assert.equal(okSource(remove(C, "C", "body", "tension")), C);
  });
});

describe("PR04: a param that is not in `with`, or no `with`, is ok and changes nothing", () => {
  it("j hook turn (has a `with`, not this param)", () => { assert.equal(okSource(remove(J, "j", "hook", "turn")), J); });
  it("j dot (no `with` at all)", () => { assert.equal(okSource(remove(J, "j", "dot", "weight")), J); });
  it("block instances too", () => {
    assert.equal(okSource(remove(BLOCK, "T", "bar", "height")), BLOCK);
    assert.equal(okSource(remove(MIXED, "T", "body", "length")), MIXED);
  });
  it("a second removal of the same param is a no-op", () => {
    const once1 = okSource(remove(FLOW3, "T", "x", "b"));
    assert.equal(okSource(remove(once1, "T", "x", "b")), once1);
  });
});

describe("PR05: refused removals name the glyph, instance and param, and write nothing", () => {
  const refuse = (src: string, g: string, inst: string, param: string): string[] => {
    const r = remove(src, g, inst, param);
    assert.equal(r.ok, false, `expected a refusal for ${g} ${inst} ${param}`);
    assert.equal("source" in r, false, "nothing is written");
    const errors = (r as { errors: string[] }).errors;
    assert.ok(errors.length > 0, "at least one error");
    return errors;
  };
  const names = (errors: string[], parts: string[]) => { for (const e of errors) for (const p of parts) assert.ok(e.includes(p), `error must name ${JSON.stringify(p)}: ${e}`); };
  it("the glyph is not in this document", () => {
    const errors = refuse(J, "Q", "hook", "radius");
    names(errors, ["Q"]);
    for (const e of errors) assert.ok(e.includes("not found in this document"), e);
  });
  it("no such instance", () => { names(refuse(J, "j", "nope", "radius"), ["j", "nope", "radius"]); });
  for (const param of ["bad name", "1x", "a-b", "r.s", "a:b", "x,y"]) {
    it(`param name that is not an identifier ${JSON.stringify(param)}`, () => { names(refuse(J, "j", "hook", param), ["j", "hook", param]); });
  }
  it("an empty param name", () => { names(refuse(J, "j", "hook", ""), ["j", "hook"]); });
  it("a present value that is not a single value (knots)", () => { names(refuse(C, "C", "body", "knots"), ["C", "body", "knots"]); });
  it("a present knots list that sits between scalars is refused too", () => { names(refuse(MIXED, "T", "body", "knots"), ["T", "body", "knots"]); });
});

describe("PR06: planParamEdit adding a param, then planParamRemove of it, gives the original back byte for byte", () => {
  it("j hook turn (flow, existing `with`)", () => {
    const added = okSource(edit(J, "j", "hook", "turn", "80"));
    assert.notEqual(added, J);
    assert.equal(okSource(remove(added, "j", "hook", "turn")), J);
  });
  it("j dot weight (no `with`)", () => {
    const added = okSource(edit(J, "j", "dot", "weight", "stem"));
    assert.notEqual(added, J);
    assert.equal(okSource(remove(added, "j", "dot", "weight")), J);
  });
  it("block instances: a new entry in an existing `with`, and a new `with`", () => {
    const a = okSource(edit(BLOCK, "T", "bar", "extra", "hairline"));
    assert.equal(okSource(remove(a, "T", "bar", "extra")), BLOCK);
    const b = glyph(["    - id: plain", "      part: stem", "      at: [10, 0]"]);
    const c = okSource(edit(b, "T", "plain", "height", "x_height"));
    assert.equal(okSource(remove(c, "T", "plain", "height")), b);
  });
});
