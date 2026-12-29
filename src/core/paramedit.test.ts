// Independent tests for issue #153 (edit a part's params), laws PE01 to PE07, from the contract's "C1. Core" section.
// Written without any implementation (planParamEdit does not exist yet). Expected texts are the contract's own examples and hand edits of the
// real foundry files (foundry/glyphs/j.yaml, foundry/glyphs/C_.yaml, foundry/glyphs/d.yaml), never output of the code under test.
//
// API as the tests expect it (contract C1):
//   planParamEdit(source, glyph, instance, param, text) -> { ok: true; source: string } | { ok: false; errors: string[] }
//   exported from ./index.ts (so also from @core).
//
// READINGS (choices the contract leaves open):
//  R1 (PE05) A text that is a plain YAML number (80, 0.5) may be written bare, as the foundry does (`turn: 80`), so re-parsing gives the
//     number; the check is `String(parsed) === text` for those. Every other text must re-parse as exactly the same string.
//  R2 (PE06) Every error names glyph, instance, param and text, except "the glyph is not in this document", which names the glyph and
//     says "not found in this document" (the planKnotEdit wording). "Names" is read as the error string containing that text.
//  R3 (PE02) The contract example `radius: r + stem / 2, turn: 80 }` fixes the spacing: ", <param>: <text>" goes right after the last
//     value and the space before the closing brace stays where it was.
//  R4 (PE04) For an instance written as a flow map the new `with` may be on the same line, so "other instances unchanged" is read as:
//     every line that is not the instance's own is identical, and the instance's own parsed keys are unchanged apart from `with`.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as core from "./index.ts";

type Result = { ok: true; source: string } | { ok: false; errors: string[] };
const plan = (source: string, glyph: string, instance: string, param: string, text: string): Result =>
  (core as unknown as { planParamEdit: (...a: string[]) => Result }).planParamEdit(source, glyph, instance, param, text);

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (name: string): string => {
  const text = readFileSync(join(ROOT, "foundry", "glyphs", name), "utf8");
  assert.ok(text.length > 0, `vacuous: ${name} is empty`);
  return text;
};
const J = read("j.yaml");
const C = read("C_.yaml");
const D = read("d.yaml");
const NL = J.includes("\r\n") ? "\r\n" : "\n";

const okSource = (r: Result): string => {
  assert.ok(r.ok, r.ok ? "" : `expected ok, got errors: ${r.errors.join(" | ")}`);
  return (r as { source: string }).source;
};
const once = (text: string, part: string): void => assert.equal(text.split(part).length, 2, `fixture check: "${part}" must occur exactly once`);
const replaceOnce = (text: string, from: string, to: string): string => { once(text, from); return text.replace(from, to); };
type Use = { id: string; part: string; with?: Record<string, unknown>; [k: string]: unknown };
const uses = (text: string): Use[] => (parse(text) as { spec: { use: Use[] } }).spec.use;
const lines = (text: string): string[] => text.split(/\r?\n/);

// Inline block-style glyph: instance `bar` has a block `with` of scalars, instance `plain` has no `with`.
const BLOCK = [
  "apiVersion: typemason/v1alpha1", "kind: Glyph", "metadata: { name: T }", "spec:", "  use:",
  "    - id: bar", "      part: crossbar", "      with:", "        length: 0.5 * x_height", "        weight: stem",
  "      at: [0, 0]",
  "    - id: plain", "      part: stem", "      at: [10, 0]",
  "    - id: tail", "      part: stem", "      with:", "        height: x_height", "      at: [20, 0]",
  "  spacing: { left: open, right: open }", "",
].join("\n");

describe("PE01: a param already in `with` changes only that value", () => {
  it("j hook radius to r: the contract's example", () => {
    const got = okSource(plan(J, "j", "hook", "radius", "r"));
    assert.equal(got, replaceOnce(J, "radius: r + stem / 2 }", "radius: r }"));
  });
  it("j hook length (first entry of the flow map) to stem", () => {
    const got = okSource(plan(J, "j", "hook", "length", "stem"));
    assert.equal(got, replaceOnce(J, "length: x_height - descender - r - stem / 2 - hairline / 2 + overshoot, radius", "length: stem, radius"));
  });
  it("block map: the scalar value changes, every other byte is kept", () => {
    assert.equal(okSource(plan(BLOCK, "T", "bar", "weight", "hairline")), replaceOnce(BLOCK, "weight: stem", "weight: hairline"));
    assert.equal(okSource(plan(BLOCK, "T", "bar", "length", "x_height")), replaceOnce(BLOCK, "length: 0.5 * x_height", "length: x_height"));
  });
  it("the text is trimmed", () => {
    assert.equal(okSource(plan(J, "j", "hook", "radius", "  r  ")), replaceOnce(J, "radius: r + stem / 2 }", "radius: r }"));
  });
});

describe("PE02: a new param in a flow `with` goes just before the closing brace", () => {
  it("j hook turn to 80: the contract's example", () => {
    const got = okSource(plan(J, "j", "hook", "turn", "80"));
    assert.equal(got, replaceOnce(J, "radius: r + stem / 2 }", "radius: r + stem / 2, turn: 80 }"));
  });
  it("an expression, and a second new param after the first edit", () => {
    const one = okSource(plan(J, "j", "hook", "weight", "stem * 1.2"));
    assert.equal(one, replaceOnce(J, "radius: r + stem / 2 }", "radius: r + stem / 2, weight: stem * 1.2 }"));
    const two = okSource(plan(one, "j", "hook", "turn", "80"));
    assert.equal(two, replaceOnce(J, "radius: r + stem / 2 }", "radius: r + stem / 2, weight: stem * 1.2, turn: 80 }"));
  });
});

describe("PE03: a new param in a block `with` is one new line after the last entry, at the entries' indent", () => {
  it("C body (a nested knots list is the last entry): a new line after the last knot line", () => {
    const lower = lines(C).find((l) => l.includes("name: lower"));
    assert.ok(lower, "fixture check: C_.yaml has the lower knot");
    const got = okSource(plan(C, "C", "body", "tension", "0.5"));
    assert.equal(got, replaceOnce(C, lower + NL, lower + NL + "        tension: 0.5" + NL));
    const back = uses(got)[0]!.with!;
    assert.equal(back["tension"], 0.5);
    assert.deepEqual(back["knots"], uses(C)[0]!.with!["knots"]);
  });
  it("scalar entries: appended after the last scalar, other instances untouched", () => {
    const got = okSource(plan(BLOCK, "T", "bar", "tail", "hairline"));
    assert.equal(got, replaceOnce(BLOCK, "        weight: stem\n", "        weight: stem\n        tail: hairline\n"));
  });
  it("the last instance in the document (nothing after its `with`)", () => {
    const got = okSource(plan(BLOCK, "T", "tail", "weight", "stem"));
    assert.equal(got, replaceOnce(BLOCK, "        height: x_height\n", "        height: x_height\n        weight: stem\n"));
  });
});

describe("PE04: an instance with no `with` gets one holding just the param", () => {
  it("j dot (flow map): parses to with { weight }, other lines and keys unchanged", () => {
    const got = okSource(plan(J, "j", "dot", "weight", "stem"));
    const before = uses(J), after = uses(got);
    assert.equal(after.length, before.length);
    assert.deepEqual(after[1]!.with, { weight: "stem" });
    const { with: _w, ...rest } = after[1]!;
    assert.deepEqual(rest, before[1]);
    assert.deepEqual(after[0], before[0]);
    const a = lines(J), b = lines(got);
    assert.equal(b.length, a.length);
    a.forEach((l, i) => { if (!l.includes("id: dot")) assert.equal(b[i], l, `line ${i + 1} must be unchanged`); });
  });
  it("d stem (flow map, other instance has a `with`): same", () => {
    const got = okSource(plan(D, "d", "stem", "height", "x_height / 2"));
    const before = uses(D), after = uses(got);
    assert.deepEqual(after[0]!.with, { height: "x_height / 2" });
    const { with: _w, ...rest } = after[0]!;
    assert.deepEqual(rest, before[0]);
    assert.deepEqual(after[1], before[1]);
    const a = lines(D), b = lines(got);
    assert.equal(b.length, a.length);
    a.forEach((l, i) => { if (!l.includes("id: stem")) assert.equal(b[i], l, `line ${i + 1} must be unchanged`); });
  });
  it("block-style instance: every original line is still there in order, and the parse is right", () => {
    const got = okSource(plan(BLOCK, "T", "plain", "height", "x_height"));
    const before = uses(BLOCK), after = uses(got);
    assert.deepEqual(after[1]!.with, { height: "x_height" });
    const { with: _w, ...rest } = after[1]!;
    assert.deepEqual(rest, before[1]);
    assert.deepEqual(after[0], before[0]);
    assert.deepEqual(after[2], before[2]);
    const b = lines(got);
    let at = 0;
    for (const l of lines(BLOCK)) { const i = b.indexOf(l, at); assert.ok(i >= at, `original line lost or reordered: ${JSON.stringify(l)}`); at = i + 1; }
  });
});

describe("PE05: whatever YAML would misread is quoted, so re-parsing gives back exactly the text", () => {
  const TEXTS = [
    "max(stem, hairline)", "min(1, 2)", "atan2(rise, run)", "clamp(x_height, 1, 2)", "lerp(stem, hairline, 0.5)",
    "-stem", "- stem", "0.35 * x_height", "(r + stem) / 2", "a.b", "r + stem / 2",
    "true", "false", "null", "stem", "80", "0.5",
  ];
  const same = (parsed: unknown, text: string): boolean => parsed === text || (typeof parsed === "number" && String(parsed) === text);
  for (const text of TEXTS) {
    it(`${JSON.stringify(text)}: flow map (existing param), flow map (new param), block map, new \`with\``, () => {
      const cases: [string, string, string, string][] = [
        [J, "j", "hook", "radius"],
        [J, "j", "hook", "turn"],
        [BLOCK, "T", "bar", "weight"],
        [BLOCK, "T", "bar", "tail"],
        [BLOCK, "T", "plain", "height"],
        [J, "j", "dot", "weight"],
      ];
      for (const [src, g, inst, param] of cases) {
        const got = okSource(plan(src, g, inst, param, text));
        const w = uses(got).find((u) => u.id === inst)!.with!;
        assert.ok(same(w[param], text), `${inst}.${param}: re-parsed ${JSON.stringify(w[param])}, wanted ${JSON.stringify(text)}`);
      }
    });
  }
  it("j hook: the neighbours of an edited value keep their values", () => {
    const got = okSource(plan(J, "j", "hook", "turn", "max(stem, hairline)"));
    const w = uses(got)[0]!.with!;
    assert.equal(w["turn"], "max(stem, hairline)");
    assert.deepEqual({ length: w["length"], radius: w["radius"] }, { length: uses(J)[0]!.with!["length"], radius: uses(J)[0]!.with!["radius"] });
  });
});

describe("PE06: refused edits, each error names glyph, instance, param and text", () => {
  const names = (errors: string[], glyph: string, instance: string, param: string, text: string) => {
    assert.ok(errors.length > 0, "at least one error");
    for (const e of errors) for (const part of [glyph, instance, param, text]) assert.ok(e.includes(part), `error must name ${JSON.stringify(part)}: ${e}`);
  };
  const refuse = (src: string, g: string, inst: string, param: string, text: string): string[] => {
    const r = plan(src, g, inst, param, text);
    assert.equal(r.ok, false, `expected a refusal for ${JSON.stringify(text)}`);
    return (r as { errors: string[] }).errors;
  };
  for (const text of ["", "   ", "\t"]) {
    it(`blank text ${JSON.stringify(text)}`, () => {
      const errors = refuse(J, "j", "hook", "radius", text);
      assert.ok(errors.length > 0);
      for (const e of errors) for (const part of ["j", "hook", "radius"]) assert.ok(e.includes(part), `error must name ${part}: ${e}`);
    });
  }
  for (const text of ["r +", "(", "2 3", "foo(", "max(1)", "r )", "1 + * 2", "a b"]) {
    it(`not an expression ${JSON.stringify(text)}`, () => { names(refuse(J, "j", "hook", "radius", text), "j", "hook", "radius", text); });
  }
  it("a param whose present value is not a single value (knots, a list)", () => {
    names(refuse(C, "C", "body", "knots", "stem"), "C", "body", "knots", "stem");
  });
  for (const param of ["bad name", "1x", "a-b", "", "r.s", "a:b", "x,y"]) {
    it(`param name that is not an identifier ${JSON.stringify(param)}`, () => {
      const errors = refuse(J, "j", "hook", param, "stem");
      assert.ok(errors.length > 0);
      for (const e of errors) for (const part of ["j", "hook", "stem"]) assert.ok(e.includes(part), `error must name ${part}: ${e}`);
    });
  }
  it("no such instance", () => { names(refuse(J, "j", "nope", "radius", "r"), "j", "nope", "radius", "r"); });
  it("the glyph is not in this document", () => {
    const errors = refuse(J, "Q", "hook", "radius", "r");
    assert.ok(errors.length > 0);
    for (const e of errors) { assert.ok(e.includes("Q"), e); assert.ok(e.includes("not found in this document"), e); }
  });
  it("nothing is written when refused (the source is only ever returned on success)", () => {
    const r = plan(J, "j", "hook", "radius", "r +");
    assert.equal("source" in r, false);
  });
});

describe("PE07: the same text again is a no-op", () => {
  it("j hook radius, as written, with and without surrounding spaces: byte-identical", () => {
    assert.equal(okSource(plan(J, "j", "hook", "radius", "r + stem / 2")), J);
    assert.equal(okSource(plan(J, "j", "hook", "radius", "  r + stem / 2 \t")), J);
  });
  it("a quoted value in j.yaml's params-style text is compared by its text (block map too)", () => {
    assert.equal(okSource(plan(BLOCK, "T", "bar", "weight", "stem")), BLOCK);
    assert.equal(okSource(plan(BLOCK, "T", "bar", "length", "0.5 * x_height")), BLOCK);
  });
  it("a text that differs only inside (not just by trimming) is a real edit", () => {
    assert.notEqual(okSource(plan(J, "j", "hook", "radius", "r+stem/2")), J);
  });
});
