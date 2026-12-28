// Independent tests for issue #122 "Contract: snapping for handle drags" (core part). Written without reading the implementation.
// Expected values are hand arithmetic from the contract: nearest multiple, ties round half up, reduced into [0,360), 3 decimals,
// tension never below one step, invalid steps refuse naming the step, {ok:false} drags pass through.
// Assumption (the contract leaves the success shape open): snapDir / snapTension return a number, or an object with ok:true and the value
// under `dir` / `tension` / `value`. A refusal is an object with ok:false and an `error` string.
import test from "node:test";
import assert from "node:assert/strict";
import * as ke from "./knotedit.ts";

type Any = number | { ok: boolean; dir?: number; tension?: number; value?: number; error?: string };
const k = ke as unknown as {
  snapDir: (d: number, step: number) => Any;
  snapTension: (t: number, step: number) => Any;
  snapHandleDrag: (r: unknown, s: { angleStep: number; tensionStep: number }) => { ok: boolean; dir?: number; tension?: number; error?: string };
  ANGLE_STEPS: unknown; DEFAULT_ANGLE_STEP: unknown; TENSION_STEP: unknown;
};
const val = (r: Any, key: "dir" | "tension"): number => {
  if (typeof r === "number") return r;
  assert.equal(r.ok, true, "expected a snapped value, got " + JSON.stringify(r));
  const v = r[key] ?? r.value;
  assert.equal(typeof v, "number", "no numeric value in " + JSON.stringify(r));
  return v as number;
};
const refused = (r: Any): string => {
  assert.ok(typeof r === "object" && r.ok === false, "expected a refusal, got " + JSON.stringify(r));
  assert.equal(typeof r.error, "string");
  return r.error as string;
};
const dir = (d: number, s: number) => val(k.snapDir(d, s), "dir");
const ten = (t: number, s: number) => val(k.snapTension(t, s), "tension");

test("constants: ANGLE_STEPS [5, 15, 45], DEFAULT_ANGLE_STEP 15, TENSION_STEP 0.05", () => {
  assert.deepEqual(k.ANGLE_STEPS, [5, 15, 45]);
  assert.equal(k.DEFAULT_ANGLE_STEP, 15);
  assert.equal(k.TENSION_STEP, 0.05);
});

test("snapDir: nearest multiple of the step (step 15: 20 -> 15, 23 -> 30, 0 -> 0, 90 -> 90)", () => {
  assert.equal(dir(20, 15), 15);
  assert.equal(dir(23, 15), 30);
  assert.equal(dir(0, 15), 0);
  assert.equal(dir(90, 15), 90);
  assert.equal(dir(22, 5), 20);
  assert.equal(dir(23, 5), 25);
  assert.equal(dir(30, 45), 45);
  assert.equal(dir(20, 45), 0);
});

test("snapDir: ties round half up (7.5/15 = 0.5 -> 15; 22.5 -> 30; 12.5 step 5 -> 15; 22.5 step 45 -> 45)", () => {
  assert.equal(dir(7.5, 15), 15);
  assert.equal(dir(7.4, 15), 0);
  assert.equal(dir(22.5, 15), 30);
  assert.equal(dir(22.4, 15), 15);
  assert.equal(dir(12.5, 5), 15);
  assert.equal(dir(22.5, 45), 45);
});

test("snapDir: a result of 360 wraps to 0 (352.5 step 15 is 23.5 steps, up to 24 = 360 -> 0; 359 -> 0; 337.5 step 45 -> 0)", () => {
  assert.equal(dir(352.5, 15), 0);
  assert.equal(dir(359, 15), 0);
  assert.equal(dir(352.4, 15), 345);
  assert.equal(dir(337.5, 45), 0);
  assert.equal(dir(359.9, 5), 0);
});

test("snapDir: the input is reduced into [0,360) first (-10 -> 350 -> 345; 370 -> 10 -> 15; -0.0004 -> 0)", () => {
  assert.equal(dir(-10, 15), 345);
  assert.equal(dir(370, 15), 15);
  assert.equal(dir(-0.0004, 15), 0);
  assert.equal(dir(720, 15), 0);
});

test("snapDir: rounded to 3 decimals (10 with step 0.3 is 33 steps = 9.9, not 9.899999999999999)", () => {
  assert.equal(dir(10, 0.3), 9.9);
  assert.equal(dir(10, 7), 7);
});

test("snapTension: nearest multiple of the step, 3 decimals (0.58 -> 0.6, 0.72 -> 0.7, 0.5 -> 0.5, 0.35 -> 0.35, 1.237 -> 1.25)", () => {
  assert.equal(ten(0.58, 0.05), 0.6);
  assert.equal(ten(0.72, 0.05), 0.7);
  assert.equal(ten(0.5, 0.05), 0.5);
  assert.equal(ten(0.35, 0.05), 0.35);
  assert.equal(ten(0.6, 0.05), 0.6);
  assert.equal(ten(1, 0.05), 1);
  assert.equal(ten(1.237, 0.05), 1.25);
});

test("snapTension: ties round half up (exact binary ties, step 0.25: 0.375 -> 0.5, 0.125 -> 0.25, 0.874 -> 0.75, 0.875 -> 1)", () => {
  assert.equal(ten(0.375, 0.25), 0.5);
  assert.equal(ten(0.874, 0.25), 0.75);
  assert.equal(ten(0.875, 0.25), 1);
  assert.equal(ten(0.625, 0.25), 0.75);
});

test("snapTension: never below one step (0.07 -> 0.05, 0.024 would round to 0 so it is 0.05, 0.01 -> 0.05, 0 -> 0.05, 0.1 step 0.25 -> 0.25)", () => {
  assert.equal(ten(0.07, 0.05), 0.05);
  assert.equal(ten(0.024, 0.05), 0.05);
  assert.equal(ten(0.01, 0.05), 0.05);
  assert.equal(ten(0, 0.05), 0.05);
  assert.equal(ten(0.1, 0.25), 0.25);
});

for (const bad of [0, -15, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
  test(`snapDir with step ${bad} refuses, naming the step`, () => {
    assert.ok(refused(k.snapDir(20, bad)).includes(String(bad)));
  });
  test(`snapTension with step ${bad} refuses, naming the step`, () => {
    assert.ok(refused(k.snapTension(0.5, bad)).includes(String(bad)));
  });
}

test("snapHandleDrag: snaps both numbers of an ok result (dir 20, tension 0.5833 with steps 15 and 0.05 -> dir 15, tension 0.6)", () => {
  const r = k.snapHandleDrag({ ok: true, dir: 20, tension: 0.5833, capped: false }, { angleStep: 15, tensionStep: 0.05 });
  assert.deepEqual(r, { ok: true, dir: 15, tension: 0.6, capped: false });
});

test("snapHandleDrag: wraps, floors the tension at one step, and honours the chosen steps", () => {
  assert.deepEqual(k.snapHandleDrag({ ok: true, dir: 352.6, tension: 0.01, capped: false }, { angleStep: 15, tensionStep: 0.05 }), { ok: true, dir: 0, tension: 0.05, capped: false });
  assert.deepEqual(k.snapHandleDrag({ ok: true, dir: 22, tension: 1.237, capped: false }, { angleStep: 5, tensionStep: 0.05 }), { ok: true, dir: 20, tension: 1.25, capped: false });
  assert.deepEqual(k.snapHandleDrag({ ok: true, dir: 30, tension: 0.5, capped: false }, { angleStep: 45, tensionStep: 0.25 }), { ok: true, dir: 45, tension: 0.5, capped: false });
});

test("snapHandleDrag: an {ok:false} drag passes through unchanged (even with invalid steps)", () => {
  const bad = { ok: false, error: "The handle was dropped on its knot, so it has no direction." };
  assert.deepEqual(k.snapHandleDrag(bad, { angleStep: 15, tensionStep: 0.05 }), bad);
  assert.deepEqual(k.snapHandleDrag(bad, { angleStep: 0, tensionStep: Number.NaN }), bad);
});

test("snapHandleDrag: invalid steps refuse, naming the step value", () => {
  const ok = { ok: true, dir: 20, tension: 0.5, capped: false };
  for (const [s, shown] of [[{ angleStep: 0, tensionStep: 0.05 }, "0"], [{ angleStep: -5, tensionStep: 0.05 }, "-5"], [{ angleStep: Number.NaN, tensionStep: 0.05 }, "NaN"], [{ angleStep: 15, tensionStep: 0 }, "0"], [{ angleStep: 15, tensionStep: -0.05 }, "-0.05"], [{ angleStep: 15, tensionStep: Number.POSITIVE_INFINITY }, "Infinity"]] as const) {
    const r = k.snapHandleDrag(ok, s);
    assert.equal(r.ok, false, JSON.stringify(s));
    assert.ok(String(r.error).includes(shown), `${r.error} should name ${shown}`);
  }
});
