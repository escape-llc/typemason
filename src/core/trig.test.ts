// Independent tests for issue #12: sin, cos, atan2, hypot, sqrt in the expression language.
// Written from the issue contract (and SPEC section 4 conventions) only, never from the implementation.
// Expected values are hand arithmetic: sin 30 = 1/2, cos 60 = 1/2, 3-4-5 triangle, 45-degree diagonals, etc.
// Rounding contract: every result is rounded to 9 decimal places.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, nonlinear, type Node, type Defs } from "./expr.ts";
import { evalTyped, type Value } from "./units.ts";

const peggy: any = await import("peggy" as string).then((m) => m.default ?? m, () => null);
if (!peggy) throw new Error("peggy is required for trig tests (no vacuous pass)");
const grammar = readFileSync(new URL("./expr.peggy", import.meta.url), "utf8");
const parse: (s: string) => Node = peggy.generate(grammar).parse;

// Environment: ell = 100 (length), emm = 200 (length), two = 2, quarter = 0.25 (ratios), neg = -4 (ratio).
const ENV: Record<string, Value> = {
  ell: { v: 100, u: "length" },
  emm: { v: 200, u: "length" },
  two: { v: 2, u: "ratio" },
  quarter: { v: 0.25, u: "ratio" },
  neg: { v: -4, u: "ratio" },
  nlen: { v: -100, u: "length" },
};
const get = (p: string): Value => {
  const x = ENV[p];
  if (!x) throw new Error(`test env has no ${p}`);
  return x;
};
const ev = (src: string): Value => evalTyped(parse(src), get);
/** Numeric equality that does not care about the sign of zero. */
const num = (src: string, want: number) => {
  const got = ev(src).v;
  assert.ok(got === want, `${src}: got ${got}, expected ${want}`);
};
const typ = (src: string, want: string) => assert.equal(ev(src).u, want, `${src} type`);

// ---------------------------------------------------------------- sin / cos values

test("sin: exact values at the standard angles (rounded to 9 places)", () => {
  for (const [a, want] of [[0, 0], [30, 0.5], [90, 1], [150, 0.5], [180, 0], [270, -1], [360, 0], [-30, -0.5], [-90, -1]] as const)
    num(`sin(${a})`, want);
});
test("cos: exact values at the standard angles (rounded to 9 places)", () => {
  for (const [a, want] of [[0, 1], [60, 0.5], [90, 0], [120, -0.5], [180, -1], [270, 0], [360, 1], [-60, 0.5], [-180, -1]] as const)
    num(`cos(${a})`, want);
});
test("sin and cos return a ratio", () => {
  typ("sin(30)", "ratio");
  typ("cos(60)", "ratio");
  typ("sin(two)", "ratio");
  typ("cos(0)", "ratio");
});
test("sin and cos accept a ratio-typed reference and an expression argument", () => {
  num("sin(two * 15)", 0.5); // 2 * 15 = 30
  num("cos(two * 30)", 0.5); // 60
  num("sin(90 - 60)", 0.5);
});
test("sin and cos of a negated call and negative sign", () => {
  num("-sin(30)", -0.5);
  num("sin(-30)", -0.5);
  num("cos(-60)", 0.5);
});

// ---------------------------------------------------------------- rounding

test("results are rounded to 9 decimal places", () => {
  // sin 1 degree = 0.017452406437..., round9 = 0.017452406
  num("sin(1)", 0.017452406);
  // cos 1 degree = 0.999847695156..., round9 = 0.999847695
  num("cos(1)", 0.999847695);
  // sin 45 = 0.707106781186..., round9 = 0.707106781
  num("sin(45)", 0.707106781);
  // sqrt 2 = 1.414213562373..., round9 = 1.414213562
  num("sqrt(2)", 1.414213562);
  // hypot 1,1 = 1.414213562373..., round9 = 1.414213562
  num("hypot(1, 1)", 1.414213562);
  // atan2(1, 2) = 26.565051177077..., round9 = 26.565051177
  num("atan2(1, 2)", 26.565051177);
});
test("rounding noise is gone: sin(180) and cos(90) are zero, sin(30) and cos(60) are 0.5", () => {
  num("sin(180)", 0);
  num("cos(90)", 0);
  num("sin(30)", 0.5);
  num("cos(60)", 0.5);
  num("sin(360)", 0);
});

// ---------------------------------------------------------------- atan2

test("atan2: values in degrees for ratios (0 right, 90 up)", () => {
  for (const [y, x, want] of [
    [1, 1, 45], [1, 0, 90], [0, 1, 0], [0, -1, 180], [-1, 0, -90],
    [-1, -1, -135], [1, -1, 135], [-1, 1, -45], [3, 3, 45],
  ] as const) num(`atan2(${y}, ${x})`, want);
});
test("atan2: result range is (-180, 180]; the negative x axis is +180, never -180", () => {
  num("atan2(0, -1)", 180);
  num("atan2(0, -5)", 180);
});
test("atan2: two lengths give a ratio angle", () => {
  num("atan2(ell, ell)", 45);
  num("atan2(emm, ell)", 63.434948823); // atan(2) = 63.4349488229...
  num("atan2(nlen, ell)", -45);
  typ("atan2(ell, ell)", "ratio");
  typ("atan2(1, 1)", "ratio");
});
test("atan2: a literal 0 adapts to the other argument's unit", () => {
  num("atan2(0, ell)", 0);
  num("atan2(ell, 0)", 90);
  num("atan2(nlen, 0)", -90);
  num("atan2(0, two)", 0);
  num("atan2(two, 0)", 90);
  typ("atan2(ell, 0)", "ratio");
  typ("atan2(0, two)", "ratio");
});
test("atan2: a length mixed with a ratio is an error", () => {
  assert.throws(() => ev("atan2(ell, two)"), /length|ratio/);
  assert.throws(() => ev("atan2(two, ell)"), /length|ratio/);
});
test("atan2(0, 0) is an error: direction of a zero vector", () => {
  assert.throws(() => ev("atan2(0, 0)"), /zero vector/);
  assert.throws(() => ev("atan2(ell - ell, ell - ell)"), /zero vector/);
  assert.throws(() => ev("atan2(two - two, two - two)"), /zero vector/);
});

// ---------------------------------------------------------------- hypot

test("hypot: ratios, 3-4-5 and 5-12-13", () => {
  num("hypot(3, 4)", 5);
  num("hypot(5, 12)", 13);
  num("hypot(4, 3)", 5);
  typ("hypot(3, 4)", "ratio");
});
test("hypot: lengths give a length", () => {
  num("hypot(ell, ell * 0.75)", 125); // 100, 75 -> 125
  typ("hypot(ell, emm)", "length");
  typ("hypot(ell, ell)", "length");
});
test("hypot: never negative, signs of the arguments do not matter", () => {
  num("hypot(-3, -4)", 5);
  num("hypot(-3, 4)", 5);
  num("hypot(3, -4)", 5);
  num("hypot(nlen, 0)", 100);
  num("hypot(0, 0)", 0);
});
test("hypot: a literal 0 adapts to the other argument's unit", () => {
  num("hypot(ell, 0)", 100);
  num("hypot(0, ell)", 100);
  typ("hypot(ell, 0)", "length");
  typ("hypot(0, ell)", "length");
  num("hypot(0, two)", 2);
  typ("hypot(0, two)", "ratio");
});
test("hypot: a length with a ratio is an error", () => {
  assert.throws(() => ev("hypot(ell, two)"), /length|ratio/);
  assert.throws(() => ev("hypot(two, ell)"), /length|ratio/);
});

// ---------------------------------------------------------------- sqrt

test("sqrt: values", () => {
  num("sqrt(0.25)", 0.5);
  num("sqrt(4)", 2);
  num("sqrt(16)", 4);
  num("sqrt(0)", 0);
  num("sqrt(1)", 1);
  num("sqrt(quarter)", 0.5);
  num("sqrt(two * 2)", 2);
  typ("sqrt(4)", "ratio");
  typ("sqrt(quarter)", "ratio");
});
test("sqrt of a negative ratio is an error", () => {
  assert.throws(() => ev("sqrt(-1)"), /./);
  assert.throws(() => ev("sqrt(neg)"), /./);
  assert.throws(() => ev("sqrt(0 - 4)"), /./);
});

// ---------------------------------------------------------------- unit errors for ratio-only functions

test("a length passed to sin, cos or sqrt is an error: expected ratio, got length", () => {
  for (const src of ["sin(ell)", "cos(ell)", "sqrt(ell)", "sin(emm)", "cos(nlen)"])
    assert.throws(() => ev(src), /expected ratio, got length/, src);
});
test("a literal 0 adapts: sin(0), cos(0), sqrt(0) are fine", () => {
  num("sin(0)", 0);
  num("cos(0)", 1);
  num("sqrt(0)", 0);
});

// ---------------------------------------------------------------- arity and unknown names

test("arity: wrong argument counts are errors naming the function", () => {
  for (const [src, fn] of [
    ["sin()", "sin"], ["sin(1, 2)", "sin"],
    ["cos()", "cos"], ["cos(1, 2)", "cos"],
    ["atan2(1)", "atan2"], ["atan2(1, 2, 3)", "atan2"],
    ["hypot(1)", "hypot"], ["hypot(1, 2, 3)", "hypot"],
    ["sqrt()", "sqrt"], ["sqrt(1, 2)", "sqrt"],
  ] as const)
    assert.throws(() => parse(src), (e: any) => String(e.message).includes(fn), src);
});
test("an unknown function error lists the available functions, old and new", () => {
  assert.throws(() => parse("tan(1)"), (e: any) => {
    const m = String(e.message);
    return /tan/.test(m) && ["min", "max", "clamp", "lerp", "abs", "sin", "cos", "atan2", "hypot", "sqrt"].every((f) => m.includes(f));
  });
});
test("out-of-scope functions stay unknown", () => {
  for (const f of ["tan", "pow", "round", "pi", "radians"]) assert.throws(() => parse(`${f}(1)`), /./, f);
});

// ---------------------------------------------------------------- composition

test("composition: trig inside arithmetic and units flow through", () => {
  num("ell * sin(30)", 50); // length * ratio = length
  typ("ell * sin(30)", "length");
  num("ell * cos(60) + ell * sin(30)", 100);
  num("hypot(ell * cos(0), ell * sin(90))", 141.421356237); // sqrt(2) * 100 = 141.4213562373...
  num("atan2(ell * sin(45), ell * cos(45))", 45);
  num("sin(atan2(1, 1))", 0.707106781); // sin 45
  num("sqrt(hypot(3, 4) - 1)", 2); // sqrt 4
  num("clamp(sin(30), 0, 1)", 0.5);
  num("max(cos(180), sin(270))", -1);
});
test("resolve() evaluates the new functions in definitions", () => {
  const v = resolve({
    a: parse("sin(30)"), b: parse("cos(60)"), c: parse("atan2(1, 1)"), d: parse("hypot(3, 4)"), e: parse("sqrt(0.25)"),
  });
  assert.deepEqual({ ...v, a: v.a! + 0 }, { a: 0.5, b: 0.5, c: 45, d: 5, e: 0.5 });
});

// ---------------------------------------------------------------- existing functions still work

test("existing functions still work", () => {
  num("min(2, 3)", 2);
  num("max(2, 3)", 3);
  num("clamp(9, 0, 5)", 5);
  num("lerp(10, 20, 0.25)", 12.5);
  num("abs(-7)", 7);
  num("min(ell, emm)", 100);
  num("lerp(ell, emm, 0.5)", 150);
  assert.throws(() => ev("min(ell, two)"), /./);
  assert.throws(() => parse("clamp(1, 2)"), /clamp/);
});

// ---------------------------------------------------------------- generated parser is not stale

test("the generated parser (expr.parser.js) knows the new functions", async () => {
  const gen: any = await import("./expr.parser.js");
  const n1 = gen.parse("sin(30)");
  assert.equal(evalTyped(n1, get).v + 0, 0.5);
  for (const src of ["cos(60)", "atan2(1, 1)", "hypot(3, 4)", "sqrt(4)"]) assert.doesNotThrow(() => gen.parse(src), src);
  assert.throws(() => gen.parse("sin(1, 2)"), /./);
});

// ---------------------------------------------------------------- nonlinear

test("nonlinear: each new function is flagged when an argument varies by master", () => {
  const defs: Defs = {
    stem: parse("84"), other: parse("10"),
    s: parse("sin(stem)"), c: parse("cos(stem)"), a: parse("atan2(stem, other)"), a2: parse("atan2(other, stem)"),
    h: parse("hypot(stem, other)"), h2: parse("hypot(other, stem)"), q: parse("sqrt(stem)"),
  };
  assert.deepEqual(nonlinear(defs, ["stem"]).sort(), ["a", "a2", "c", "h", "h2", "q", "s"]);
});
test("nonlinear: flagged through another name, and not flagged when nothing varies", () => {
  const defs: Defs = {
    stem: parse("84"), fixed: parse("30"),
    via: parse("stem * 2"), s_via: parse("sin(via)"),
    s_fixed: parse("sin(fixed)"), h_fixed: parse("hypot(fixed, 4)"), q_fixed: parse("sqrt(fixed)"), a_fixed: parse("atan2(fixed, 1)"),
    c_fixed: parse("cos(fixed)"),
  };
  assert.deepEqual(nonlinear(defs, ["stem"]), ["s_via"]);
});
