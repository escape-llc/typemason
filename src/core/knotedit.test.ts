import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { knotLocks, planKnotEdit } from "./knotedit.ts";

// Tiny expect over node:assert (src/core tests run under node:test, not vitest).
const expect = (a: unknown) => ({
  toBe: (b: unknown) => assert.equal(a, b),
  toEqual: (b: unknown) => assert.deepEqual(a, b),
  toContain: (b: string) => assert.ok(String(a).includes(b), `expected to contain ${JSON.stringify(b)}`),
  toMatch: (re: RegExp) => assert.match(String(a), re),
  toBeGreaterThan: (b: number) => assert.ok((a as number) > b),
  toBeGreaterThanOrEqual: (b: number) => assert.ok((a as number) >= b),
  not: { toContain: (b: string) => assert.ok(!String(a).includes(b), `expected not to contain ${JSON.stringify(b)}`) },
});

/*
 * Contract: issue #96, "slice B contract" plus the owner ruling (a coordinate that is not `<ratio literal> * <name>`
 * is LOCKED, no fallback to a raw number or a relative offset).
 *
 * Shapes fixed by this test file (the implementer provides them in src/core/knotedit.ts):
 *   planKnotEdit(source, glyph, instance, knotIndex, drop, ctx)
 *     source     the full text of the Glyph YAML document (shape of foundry/glyphs/C_.yaml)
 *     glyph      metadata.name (here "C")
 *     instance   the `id` of an entry in spec.use (here "body")
 *     knotIndex  index into that instance's `with.knots` (0-based)
 *     drop       { x?: number; y?: number } in font units. An axis that is OMITTED is "not moved" and is never
 *                touched or checked for lock. An axis whose dropped value equals the current evaluated value
 *                is also "not moved". Only moved axes are rewritten, and only moved axes can lock the edit.
 *     ctx        { values: Record<string, number> }: the evaluated value of every name the `at` expressions
 *                use, for the master being shown. A needed name missing from values is an error (ok:false).
 *   result: { ok: true, source: string }  the full patched YAML text
 *        or { ok: false, errors: string[] } nothing to write. Each lock error names the glyph, the instance,
 *                the knot (its name and index) and the offending expression text.
 *
 * Rewrite rule: coordinate `<ratio> * <name>` keeps `<name>` and `<ratio>` becomes drop / values[name], rounded
 * to 3 decimals, written as the shortest JS number text (0.8, not 0.800). Everything else in the text is
 * byte-for-byte unchanged. All expected numbers below are hand arithmetic.
 */

const SOURCE = `# yaml-language-server: $schema=../schema/typemason.v1alpha1.schema.yaml
apiVersion: typemason/v1alpha1
kind: Glyph
metadata: { name: C, labels: { case: upper, form: round } }
spec:
  unicodes: [U+0043]
  params: { width: 1.3 * x_height }
  use:
    - id: body
      part: spline
      with:
        knots:
          # the top terminal
          - { name: head, at: [0.9 * width, 0.77 * cap_height], dir: 118, width: hairline } # keep me
          - { name: crown, at: [0.52 * width, cap_height + overshoot - hairline / 2], dir: 180, width: hairline }
          - { name: side, at: [stem / 2, 0.5 * cap_height], dir: 270, width: stem }
          - { name: base, at: [0.52 * width, hairline / 2 - overshoot], dir: 0, width: hairline }
          - { name: lower, at: [width, 0.27 * cap_height], dir: 58, width: join_thin * hairline }
  spacing: { left: round, right: open }
`;

// width 850, cap_height 700 for the master shown. head is at (0.9*850, 0.77*700) = (765, 539).
const ctx = { values: { width: 850, cap_height: 700, x_height: 654, stem: 80, hairline: 20, overshoot: 10, join_thin: 1.5 } };

const HEAD_LINE = "          - { name: head, at: [0.9 * width, 0.77 * cap_height], dir: 118, width: hairline } # keep me";
const at = (head: string) => HEAD_LINE.replace("[0.9 * width, 0.77 * cap_height]", `[${head}]`);

function ok(r: ReturnType<typeof planKnotEdit>): string {
  if (!r.ok) throw new Error("expected ok, got errors: " + r.errors.join(" | "));
  return r.source;
}
function fail(r: ReturnType<typeof planKnotEdit>): string[] {
  if (r.ok) throw new Error("expected errors, got ok");
  return r.errors;
}

describe("planKnotEdit: ratio rewrite", () => {
  it("keeps the ratio when the x drop is the current value (765 / 850 = 0.9)", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 765 }, ctx));
    expect(out).toBe(SOURCE);
  });

  it("rewrites x: drop 680 gives 680 / 850 = 0.8 and y is untouched", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 680 }, ctx));
    expect(out).toBe(SOURCE.replace(HEAD_LINE, at("0.8 * width, 0.77 * cap_height")));
  });

  it("rewrites y: drop 490 gives 490 / 700 = 0.7 and x is untouched", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { y: 490 }, ctx));
    expect(out).toBe(SOURCE.replace(HEAD_LINE, at("0.9 * width, 0.7 * cap_height")));
  });

  it("rewrites both axes in one drop", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 680, y: 490 }, ctx));
    expect(out).toBe(SOURCE.replace(HEAD_LINE, at("0.8 * width, 0.7 * cap_height")));
  });

  it("rounds to 3 decimals: 700 / 850 = 0.82352... gives 0.824; 500 / 700 = 0.71428... gives 0.714", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 700, y: 500 }, ctx));
    expect(out).toBe(SOURCE.replace(HEAD_LINE, at("0.824 * width, 0.714 * cap_height")));
  });

  it("writes whole ratios without a decimal point: drop 850 gives 1 * width", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 850 }, ctx));
    expect(out).toBe(SOURCE.replace(HEAD_LINE, at("1 * width, 0.77 * cap_height")));
  });

  it("an axis dropped at its current evaluated value is byte-identical (x 765 with y moved)", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 765, y: 490 }, ctx));
    expect(out).toBe(SOURCE.replace(HEAD_LINE, at("0.9 * width, 0.7 * cap_height")));
  });

  it("works on any knot index: knot 4 (lower) y 0.27 * cap_height, drop 350 gives 0.5", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 4, { y: 350 }, ctx));
    expect(out).toBe(SOURCE.replace("at: [width, 0.27 * cap_height]", "at: [width, 0.5 * cap_height]"));
  });

  it("works when only one axis is editable: crown x is 0.52 * width, drop 425 gives 0.5", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 1, { x: 425 }, ctx));
    expect(out).toBe(SOURCE.replace("[0.52 * width, cap_height + overshoot", "[0.5 * width, cap_height + overshoot"));
  });

  it("uses the reference value from ctx (a different master): width 900, drop 450 gives 0.5", () => {
    const bold = { values: { ...ctx.values, width: 900 } };
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 450 }, bold));
    expect(out).toBe(SOURCE.replace(HEAD_LINE, at("0.5 * width, 0.77 * cap_height")));
  });

  it("never writes a raw coordinate: no dropped number appears in the output", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 612, y: 333.25 }, ctx));
    expect(out).not.toContain("612,");
    expect(out).not.toContain("333.25");
    expect(out).toMatch(/at: \[0\.72 \* width, 0\.476 \* cap_height\]/); // 612/850 = 0.72, 333.25/700 = 0.476071.. -> 0.476
  });

  it("is deterministic: the same call gives the same bytes", () => {
    const a = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 680, y: 490 }, ctx));
    const b = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 680, y: 490 }, ctx));
    expect(a).toBe(b);
  });
});

describe("planKnotEdit: preservation", () => {
  it("changes only the one expression: the header comment, knot comments, trailing comment and layout survive", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 680 }, ctx));
    expect(out.startsWith("# yaml-language-server: $schema=../schema/typemason.v1alpha1.schema.yaml\n")).toBe(true);
    expect(out).toContain("          # the top terminal\n");
    expect(out).toContain("dir: 118, width: hairline } # keep me\n");
    expect(out.split("\n").length).toBe(SOURCE.split("\n").length);
    // Every line except the head line is identical.
    const a = SOURCE.split("\n"), b = out.split("\n");
    const diff = a.map((l, n) => (l === b[n] ? -1 : n)).filter((n) => n >= 0);
    expect(diff).toEqual([a.indexOf(HEAD_LINE)]);
  });

  it("an edit to knot 0 leaves knots 1 to 4 byte-identical", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { x: 680, y: 490 }, ctx));
    for (const name of ["crown", "side", "base", "lower"]) {
      const line = (s: string) => s.split("\n").find((l) => l.includes(`name: ${name},`));
      expect(line(out)).toBe(line(SOURCE));
    }
  });
});

describe("planKnotEdit: locked forms (owner ruling: no fallback)", () => {
  it("knot 2 (side) x is `stem / 2`: moving x is refused, naming glyph, instance, knot and expression", () => {
    const errs = fail(planKnotEdit(SOURCE, "C", "body", 2, { x: 100 }, ctx));
    expect(errs.length).toBeGreaterThan(0);
    const text = errs.join("\n");
    expect(text).toContain("C");
    expect(text).toContain("body");
    expect(text).toContain("side");
    expect(text).toContain("stem / 2");
  });

  it("knot 2 (side) y is `0.5 * cap_height`, still editable when only y moves (350 -> 0.5 stays; 280 -> 0.4)", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 2, { y: 280 }, ctx));
    expect(out).toBe(SOURCE.replace("at: [stem / 2, 0.5 * cap_height]", "at: [stem / 2, 0.4 * cap_height]"));
  });

  it("a locked x with an editable y moved together: nothing is written", () => {
    const errs = fail(planKnotEdit(SOURCE, "C", "body", 2, { x: 100, y: 280 }, ctx));
    expect(errs.join("\n")).toContain("stem / 2");
  });

  it("an unmoved locked axis does not block the edit of the other (x dropped at its current 40 = stem / 2)", () => {
    const out = ok(planKnotEdit(SOURCE, "C", "body", 2, { x: 40, y: 280 }, ctx));
    expect(out).toContain("at: [stem / 2, 0.4 * cap_height]");
  });

  it("knot 3 (base) y is `hairline / 2 - overshoot`: locked, expression named", () => {
    const errs = fail(planKnotEdit(SOURCE, "C", "body", 3, { y: 50 }, ctx));
    const text = errs.join("\n");
    expect(text).toContain("base");
    expect(text).toContain("hairline / 2 - overshoot");
    expect(text).toContain("body");
  });

  it("knot 1 (crown) y is `cap_height + overshoot - hairline / 2`: locked", () => {
    const errs = fail(planKnotEdit(SOURCE, "C", "body", 1, { y: 650 }, ctx));
    expect(errs.join("\n")).toContain("cap_height + overshoot - hairline / 2");
    expect(errs.join("\n")).toContain("crown");
  });

  it("knot 4 (lower) x is the bare name `width`: locked, never rewritten to a raw number", () => {
    const errs = fail(planKnotEdit(SOURCE, "C", "body", 4, { x: 800 }, ctx));
    const text = errs.join("\n");
    expect(text).toContain("lower");
    expect(text).toContain("width");
    expect(text).toContain("body");
  });

  it("a reference value of 0 locks the coordinate (width 0 cannot give a ratio)", () => {
    const zero = { values: { ...ctx.values, width: 0 } };
    const errs = fail(planKnotEdit(SOURCE, "C", "body", 0, { x: 100 }, zero));
    const text = errs.join("\n");
    expect(text).toContain("0.9 * width");
    expect(text).toContain("head");
    expect(text).toContain("body");
  });

  it("a zero reference on an axis that did not move is not an error", () => {
    const zero = { values: { ...ctx.values, width: 0 } };
    const out = ok(planKnotEdit(SOURCE, "C", "body", 0, { y: 490 }, zero));
    expect(out).toBe(SOURCE.replace(HEAD_LINE, at("0.9 * width, 0.7 * cap_height")));
  });

  it("a name missing from ctx.values is an error that names it", () => {
    const errs = fail(planKnotEdit(SOURCE, "C", "body", 0, { x: 680 }, { values: { cap_height: 700 } }));
    expect(errs.join("\n")).toContain("width");
  });

  it("never returns ok with a raw number: every locked refusal has no source", () => {
    const r = planKnotEdit(SOURCE, "C", "body", 3, { y: 123.4 }, ctx);
    expect(r.ok).toBe(false);
    expect("source" in r).toBe(false);
  });
});

describe("planKnotEdit: bad addresses", () => {
  it("unknown glyph names the glyph", () => {
    const errs = fail(planKnotEdit(SOURCE, "Z", "body", 0, { x: 1 }, ctx));
    expect(errs.join("\n")).toContain("Z");
  });

  it("unknown instance names the instance", () => {
    const errs = fail(planKnotEdit(SOURCE, "C", "nope", 0, { x: 1 }, ctx));
    expect(errs.join("\n")).toContain("nope");
  });

  it("knot index past the end or negative is an error", () => {
    expect(planKnotEdit(SOURCE, "C", "body", 5, { x: 1 }, ctx).ok).toBe(false);
    expect(planKnotEdit(SOURCE, "C", "body", -1, { x: 1 }, ctx).ok).toBe(false);
  });

  it("source that is not YAML is an error, not a throw", () => {
    expect(planKnotEdit("{ a: [", "C", "body", 0, { x: 1 }, ctx).ok).toBe(false);
  });
});

// knotLocks(source, glyph): Record<"<instance>:<knotIndex>", reason>. A knot is listed when EITHER coordinate is not
// `<ratio literal> * <name>`; the reason (contract point 5, #96 locks and labels) is exactly
// "Knot <name|index>: <axis> is `<expr>`, not <ratio> * <name>. Not draggable; edit it in the YAML.", no glyph/instance prefix.
describe("knotLocks", () => {
  it("lists exactly the knots with a non-ratio coordinate: crown y, side x, base y, lower x", () => {
    assert.deepEqual(Object.keys(knotLocks(SOURCE, "C")).sort(), ["body:1", "body:2", "body:3", "body:4"]);
  });

  it("knot 0 (head, both ratio forms) is absent", () => {
    assert.equal("body:0" in knotLocks(SOURCE, "C"), false);
  });

  it("each reason is the short form: knot name, axis, expression, no glyph or instance", () => {
    const l = knotLocks(SOURCE, "C");
    const want: [string, string, string, string][] = [["body:1", "crown", "y", "cap_height + overshoot - hairline / 2"], ["body:2", "side", "x", "stem / 2"], ["body:3", "base", "y", "hairline / 2 - overshoot"], ["body:4", "lower", "x", "width"]];
    for (const [key, name, axis, expr] of want) {
      assert.equal(l[key], `Knot ${name}: ${axis} is \`${expr}\`, not <ratio> * <name>. Not draggable; edit it in the YAML.`);
    }
  });

  it("is deterministic and does not change for another glyph name or bad source", () => {
    assert.deepEqual(knotLocks(SOURCE, "C"), knotLocks(SOURCE, "C"));
    assert.deepEqual(knotLocks(SOURCE, "Z"), {});
    assert.deepEqual(knotLocks("{ a: [", "C"), {});
  });
});

describe("knotLocks: unnamed knot", () => {
  it("uses the knot index in place of a missing name (contract point 5)", () => {
    const unnamed = SOURCE.replace("{ name: side, at:", "{ at:");
    assert.equal(knotLocks(unnamed, "C")["body:2"], "Knot 2: x is `stem / 2`, not <ratio> * <name>. Not draggable; edit it in the YAML.");
  });
});

describe("knotLocks: both axes locked", () => {
  it("joins the two axes with ' and ' in one reason (contract point 5)", () => {
    const both = SOURCE.replace("{ name: side, at: [stem / 2, 0.5 * cap_height]", "{ name: side, at: [stem / 2, hairline / 2 - overshoot]");
    assert.equal(knotLocks(both, "C")["body:2"], "Knot side: x is `stem / 2` and y is `hairline / 2 - overshoot`, not <ratio> * <name>. Not draggable; edit it in the YAML.");
  });
});
