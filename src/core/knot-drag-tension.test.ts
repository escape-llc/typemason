// Independent tests for issue #140 (editor: handle drags find tension from the real curve), core laws KE14 to KE18.
// Written from the issue's contract and SPEC.md section 6 (the handle rule, per-knot tension, corner knots) without reading the code.
// Every expected number is hand arithmetic, shown in a comment beside it; nothing was computed by running code.
//
// Base geometry (open stroke "SQ"): k0 = (0,0) dir 0; k1 = (100,100) dir 90; stroke tension S = 0.5.
//   Segment k0 -> k1: d = |(100,100)| = 141.4214, d/3 = 47.1405.
//   k0's out handle along +x (tP = (1,0)) and k1's din = 90 (tQ = (0,1)): the lines y = 0 and x = 100 meet at M = (100,0):
//   t = |k0 M| = 100 and s = |M k1| = 100, both > 0. So a drop at (L,0) gives tension = L / (c * 100).
//
// READINGS (choices the contract does not settle word for word):
//   R1 the results carry exactly the keys of KE16 (`ok`, `dir`/`turn`, `tension`/`scale`, `capped`) and nothing else.
//   R2 error text is checked loosely (a non-empty sentence naming the thing that is wrong), never word for word.
//   R3 a drop exactly at distance d is not tested (a one-ulp difference in d would decide it); 140 and 142 straddle d = 141.42.
import test from "node:test";
import assert from "node:assert/strict";
import * as ke from "./knotedit.ts";

// ---------------------------------------------------------------- API as the tests expect it (the new signatures do not exist yet)
type Pt = readonly [number, number];
interface SideT { turn?: number; scale?: number }
interface DragKnot { at: Pt; dir: number; tension?: number; in?: SideT; out?: SideT }
interface DragStroke { closed: boolean; tension: number; knots: readonly DragKnot[] }
type Side = "in" | "out";
type Drag = { ok: true; dir: number; tension: number; capped: boolean } | { ok: false; error: string };
type CornerDrag = { ok: true; turn: number; scale: number; capped: boolean } | { ok: false; error: string };
const api = ke as unknown as {
  dragHandle: (s: DragStroke, i: number, side: Side, to: Pt) => Drag;
  dragCornerHandle: (s: DragStroke, i: number, side: Side, to: Pt) => CornerDrag;
  snapHandleDrag: (d: Drag, s: { angleStep: number; tensionStep: number }) => Drag;
  snapCornerDrag: (d: CornerDrag, s: { angleStep: number; scaleStep: number }) => CornerDrag;
};
const fn = <T>(f: T, name: string): T => { if (typeof f !== "function") throw new Error(`${name} is not exported from knotedit.ts`); return f; };
const lock = (s: DragStroke, i: number, side: Side, to: Pt): Drag => fn(api.dragHandle, "dragHandle")(s, i, side, to);
const unlk = (s: DragStroke, i: number, side: Side, to: Pt): CornerDrag => fn(api.dragCornerHandle, "dragCornerHandle")(s, i, side, to);
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => { assert.equal(r.ok, true, "expected ok, got " + JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
const bad = <T extends { ok: boolean }>(r: T): string => {
  assert.equal(r.ok, false, "expected a refusal, got " + JSON.stringify(r));
  const e = (r as unknown as { error: unknown }).error;
  assert.ok(typeof e === "string" && e.trim().length > 0, "a refusal carries a non-empty error string");
  return e as string;
};
const TOL = 1e-9;
const near = (got: number | undefined, want: number, what: string) => assert.ok(got !== undefined && Math.abs(got - want) <= TOL, `${what}: expected ${want}, got ${got}`);
const rad = (d: number) => (d * Math.PI) / 180;
const polar = (at: Pt, deg: number, len: number): Pt => [at[0] + len * Math.cos(rad(deg)), at[1] + len * Math.sin(rad(deg))];

const K0: DragKnot = { at: [0, 0], dir: 0, tension: 0.5 };
const K1: DragKnot = { at: [100, 100], dir: 90, tension: 0.5 };
const SQ: DragStroke = { closed: false, tension: 0.5, knots: [K0, K1] };
const withK = (s: DragStroke, i: number, patch: Partial<DragKnot>): DragStroke => ({ ...s, knots: s.knots.map((k, j) => (j === i ? { ...k, ...patch } : k)) });

// ================================================================ KE14 locked drag: the tangents meet
test("KE14 meets: P = (0,0) out toward +x, Q din 90: M = (100,0), t = 100; a drop at (50,0) gives tension 50 / 100 = 0.5, dir 0, uncapped", () => {
  assert.deepEqual(lock(SQ, 0, "out", [50, 0]), { ok: true, dir: 0, tension: 0.5, capped: false });
});

test("KE14 meets: tension = L / t for several lengths: (20,0) 0.2, (100,0) 1, (140,0) 1.4 (140 < d = 141.42, still uncapped)", () => {
  for (const [x, want] of [[20, 0.2], [100, 1], [140, 1.4]] as const) {
    const r = ok(lock(SQ, 0, "out", [x, 0]));
    near(r.tension, want, `x ${x}`); assert.equal(r.capped, false, `x ${x}`);
  }
});

test("KE14: the result does not depend on the knot's own tension (the old ratio rule did): 0.1, 0.5, 3 and none all give 0.5 at (50,0)", () => {
  for (const t of [0.1, 0.5, 3, undefined]) {
    const k0: DragKnot = t === undefined ? { at: [0, 0], dir: 0 } : { at: [0, 0], dir: 0, tension: t };
    near(ok(lock({ ...SQ, knots: [k0, K1] }, 0, "out", [50, 0])).tension, 0.5, `tension ${t}`);
  }
});

test("KE14 rotation changes t: at 30 degrees t = 100 / cos 30 = 115.47 (M = (100, 57.74), s = 42.26 > 0), L = 40 gives 40 / 115.47 = 0.3464 -> 0.346; at 0 degrees L = 40 gives 0.4", () => {
  near(ok(lock(SQ, 0, "out", [40, 0])).tension, 0.4, "0 degrees");
  const r = ok(lock(SQ, 0, "out", polar([0, 0], 30, 40)));
  near(r.tension, 0.346, "30 degrees"); near(r.dir, 30, "dir 30");
});

test("KE14 in side: K = k1, the drop (100,60) gives a = angle of (k1 - to) = (0,40) = 90 = din; k0's dout = 0, so M = (100,0), |k1 M| = 100; tension 40 / 100 = 0.4, dir 90", () => {
  assert.deepEqual(lock(SQ, 1, "in", [100, 60]), { ok: true, dir: 90, tension: 0.4, capped: false });
});

test("KE14 in side direction: a drop at (100,140) is behind the knot's travel: a = angle of (0,-40) = 270, dir 270 (KE02 direction rule)", () => {
  near(ok(lock(SQ, 1, "in", [100, 140])).dir, 270, "dir");
});

test("KE14 the other tangent is the neighbour's dout / din, not its dir: k0 dir 45 with out turn -45 (dout 0) gives the same 0.4 on the in side", () => {
  const s = withK(SQ, 0, { dir: 45, out: { turn: -45 } });
  near(ok(lock(s, 1, "in", [100, 60])).tension, 0.4, "dout 0");
  // with dout = dir = 45 the lines y = x and x = 100 meet at (100,100) = k1, so s = 0 (not > 0): the fallback (d/3 = 47.14, S = 0.5): 40 * 0.5 / 47.1405 = 0.4243.
  near(ok(lock(withK(SQ, 0, { dir: 45 }), 1, "in", [100, 60])).tension, 0.424, "dout 45 falls back");
});

test("KE14 the other tangent on the out side is the next knot's din = dir + in.turn: k1 dir 135 with in turn -45 (din 90) gives the same 0.5 at (50,0)", () => {
  const s = withK(SQ, 1, { dir: 135, in: { turn: -45 } });
  near(ok(lock(s, 0, "out", [50, 0])).tension, 0.5, "din 90");
  // with din = dir = 135 the lines y = 0 and y - 100 = -(x - 100) meet at (200,0): t = 200, s = 141.42; tension 50 / 200 = 0.25.
  near(ok(lock(withK(SQ, 1, { dir: 135 }), 0, "out", [50, 0])).tension, 0.25, "din 135");
});

test("KE14 the new dir subtracts the dragged side's turn (KE02): out turn 30 and a drop at angle 0 gives dir 330; the tension uses the DROPPED direction (a = 0, t = 100) and c = out scale", () => {
  const s = withK(SQ, 0, { out: { turn: 30, scale: 2 } });
  const r = ok(lock(s, 0, "out", [50, 0]));
  near(r.dir, 330, "dir 0 - 30 -> 330");
  near(r.tension, 0.25, "L / (c t) = 50 / (2 * 100)");
});

test("KE14 in side with turn and scale: in turn -20, scale 4: a = 90, dir = 90 + 20 = 110; tension = 40 / (4 * 100) = 0.1", () => {
  const s = withK(SQ, 1, { in: { turn: -20, scale: 4 } });
  const r = ok(lock(s, 1, "in", [100, 60]));
  near(r.dir, 110, "dir"); near(r.tension, 0.1, "tension");
});

test("KE14 only the dragged side's scale counts: out scale 2 does not enter an in drag (0.4), in scale 2 does not enter an out drag (0.5)", () => {
  near(ok(lock(withK(SQ, 1, { out: { scale: 2 } }), 1, "in", [100, 60])).tension, 0.4, "in drag");
  near(ok(lock(withK(SQ, 0, { in: { scale: 2 } }), 0, "out", [50, 0])).tension, 0.5, "out drag");
});

// ---------------------------------------------------------------- the cap
test("KE14 capped: a drop at (150,0), L = 150 >= d = 141.42: the smallest tension reaching d is d / t = 141.4214 / 100 = 1.41421 -> 1.414, capped true", () => {
  assert.deepEqual(lock(SQ, 0, "out", [150, 0]), { ok: true, dir: 0, tension: 1.414, capped: true });
});

test("KE14 capped: every farther drop gives the same value (L = 142, 150, 400, 5000 all 1.414)", () => {
  for (const x of [142, 150, 400, 5000]) { const r = ok(lock(SQ, 0, "out", [x, 0])); near(r.tension, 1.414, `x ${x}`); assert.equal(r.capped, true, `x ${x}`); }
});

test("KE14 capped with c = 2: d / (c t) = 141.4214 / 200 = 0.7071 -> 0.707", () => {
  const r = ok(lock(withK(SQ, 0, { out: { scale: 2 } }), 0, "out", [150, 0]));
  near(r.tension, 0.707, "tension"); assert.equal(r.capped, true);
});

test("KE14 capped on the in side: to (100,-60), L = 160 >= d: a = angle of (0,160) = 90, t = 100, so d / t = 1.414", () => {
  const r = ok(lock(SQ, 1, "in", [100, -60]));
  near(r.tension, 1.414, "tension"); assert.equal(r.capped, true); near(r.dir, 90, "dir");
});

test("KE14 uncapped just short of the cap: (140,0) is 1.4, capped false; (142,0) is 1.414, capped true", () => {
  assert.equal(ok(lock(SQ, 0, "out", [140, 0])).capped, false);
  assert.equal(ok(lock(SQ, 0, "out", [142, 0])).capped, true);
});

// ---------------------------------------------------------------- the fallback
test("KE14 fallback (parallel tangents): a drop at (0,50) is parallel to din 90; d/3 = 47.1405, S = 0.5: tension = 50 * 0.5 / 47.1405 = 0.5303 -> 0.53", () => {
  const r = ok(lock(SQ, 0, "out", [0, 50]));
  near(r.tension, 0.53, "tension"); assert.equal(r.capped, false); near(r.dir, 90, "dir");
});

test("KE14 fallback scales with S: S = 1 gives 50 * 1 / 47.1405 = 1.0607 -> 1.061; S = 0.25 gives 50 * 0.25 / 47.1405 = 0.2652 -> 0.265", () => {
  near(ok(lock({ ...SQ, tension: 1 }, 0, "out", [0, 50])).tension, 1.061, "S 1");
  near(ok(lock({ ...SQ, tension: 0.25 }, 0, "out", [0, 50])).tension, 0.265, "S 0.25");
});

test("KE14 fallback with c = 2: tension = L * S / (c * d/3) = 50 * 0.5 / (2 * 47.1405) = 0.2652 -> 0.265", () => {
  near(ok(lock(withK(SQ, 0, { out: { scale: 2 } }), 0, "out", [0, 50])).tension, 0.265, "tension");
});

test("KE14 fallback when M is behind P (a drop at (-50,0), direction 180: the lines meet at (100,0), t = -100 < 0): the same 0.53", () => {
  const r = ok(lock(SQ, 0, "out", [-50, 0]));
  near(r.tension, 0.53, "tension"); assert.equal(r.capped, false);
});

test("KE14 fallback when M is behind Q (s < 0): k1 din 270 (dir 270) and a drop at (50,0): the lines meet at (100,0), s = |M k1| measured along tQ = (0,-1): Q - s tQ = (100, 100 + s) = (100,0), s = -100: fallback 0.53", () => {
  near(ok(lock(withK(SQ, 1, { dir: 270 }), 0, "out", [50, 0])).tension, 0.53, "tension");
});

test("KE14 fallback capped: a drop at (0,200) (L = 200 >= d): the smallest tension reaching d is 3 * S / c = 1.5 (S = 0.5); S = 1 gives 3; c = 2 gives 0.75", () => {
  const r = ok(lock(SQ, 0, "out", [0, 200]));
  near(r.tension, 1.5, "S 0.5"); assert.equal(r.capped, true);
  near(ok(lock({ ...SQ, tension: 1 }, 0, "out", [0, 200])).tension, 3, "S 1");
  near(ok(lock(withK(SQ, 0, { out: { scale: 2 } }), 0, "out", [0, 200])).tension, 0.75, "c 2");
});

test("KE14 with S = 0 the fallback is refused, but a stroke whose tangents meet is not (tension L / t = 0.5 at (50,0))", () => {
  bad(lock({ ...SQ, tension: 0 }, 0, "out", [0, 50]));
  near(ok(lock({ ...SQ, tension: 0 }, 0, "out", [50, 0])).tension, 0.5, "meets, S = 0");
});

// ---------------------------------------------------------------- stroke shape: closed, wrap, longer strokes
// W: a closed stroke whose last knot (index 2) comes before k0' = (100,100) dir 90 (the wrap segment), and whose first knot's previous knot is (0,0) dir 0.
//   knots: [ (100,100) dir 90, (300,300) dir 0, (0,0) dir 0 ]; segment 2 -> 0 is the base geometry again.
const W: DragStroke = { closed: true, tension: 0.5, knots: [{ at: [100, 100], dir: 90, tension: 0.5 }, { at: [300, 300], dir: 0, tension: 0.5 }, { at: [0, 0], dir: 0, tension: 0.5 }] };

test("KE14 closed wrap: out of the LAST knot goes to the first: (50,0) gives 0.5 exactly as the base case", () => {
  assert.deepEqual(lock(W, 2, "out", [50, 0]), { ok: true, dir: 0, tension: 0.5, capped: false });
});

test("KE14 closed wrap: in of the FIRST knot comes from the last: (100,60) gives 0.4 and dir 90", () => {
  assert.deepEqual(lock(W, 0, "in", [100, 60]), { ok: true, dir: 90, tension: 0.4, capped: false });
});

test("KE14 closed wrap capped: out of the last knot at (150,0) is 1.414 capped", () => {
  const r = ok(lock(W, 2, "out", [150, 0]));
  near(r.tension, 1.414, "tension"); assert.equal(r.capped, true);
});

test("KE14 an interior knot uses its own segment: the same geometry as the base case lies between knots 1 and 2 of a three-knot open stroke (offset by (-500,7) to prove no absolute origin is assumed)", () => {
  const o = (p: Pt): Pt => [p[0] - 500, p[1] + 7];
  const s: DragStroke = { closed: false, tension: 0.5, knots: [{ at: [0, 0], dir: 33 }, { at: o([0, 0]), dir: 0, tension: 0.5 }, { at: o([100, 100]), dir: 90, tension: 0.5 }, { at: [900, 900], dir: 12 }] };
  near(ok(lock(s, 1, "out", o([50, 0]))).tension, 0.5, "out of knot 1");
  near(ok(lock(s, 2, "in", o([100, 60]))).tension, 0.4, "in of knot 2");
});

// ================================================================ KE15 unlocked drag
test("KE15 meets: turn = a - dir; scale = L / (T t). k0 dir 20, T = 0.4, drop (50,0): turn = 0 - 20 = -20, scale = 50 / (0.4 * 100) = 1.25", () => {
  const s = withK(SQ, 0, { dir: 20, tension: 0.4 });
  assert.deepEqual(unlk(s, 0, "out", [50, 0]), { ok: true, turn: -20, scale: 1.25, capped: false });
});

test("KE15: the knot's dir and tension are unchanged by the call and the side's existing scale does not enter (out scale 7 still gives 1.25)", () => {
  const s = withK(SQ, 0, { dir: 20, tension: 0.4, out: { turn: 5, scale: 7 } });
  const r = ok(unlk(s, 0, "out", [50, 0]));
  near(r.turn, -20, "turn"); near(r.scale, 1.25, "scale");
});

test("KE15 in side: k1 dir 90 T = 0.5, drop (100,60): a = 90, turn 0, scale = 40 / (0.5 * 100) = 0.8", () => {
  assert.deepEqual(unlk(SQ, 1, "in", [100, 60]), { ok: true, turn: 0, scale: 0.8, capped: false });
});

test("KE15 fallback: a drop at (0,50) with T = 0.4: turn 90, scale = L * S / (T * d/3) = 50 * 0.5 / (0.4 * 47.1405) = 1.3258 -> 1.326", () => {
  const r = ok(unlk(withK(SQ, 0, { tension: 0.4 }), 0, "out", [0, 50]));
  near(r.turn, 90, "turn"); near(r.scale, 1.326, "scale"); assert.equal(r.capped, false);
});

test("KE15 capped: a drop at (150,0), T = 0.4: the smallest scale reaching d is d / (T t) = 141.4214 / 40 = 3.5355 -> 3.536, capped", () => {
  const r = ok(unlk(withK(SQ, 0, { tension: 0.4 }), 0, "out", [150, 0]));
  near(r.scale, 3.536, "scale"); assert.equal(r.capped, true);
});

test("KE15 fallback capped: (0,200), T = 0.4: 3 * S / T = 3 * 0.5 / 0.4 = 3.75", () => {
  const r = ok(unlk(withK(SQ, 0, { tension: 0.4 }), 0, "out", [0, 200]));
  near(r.scale, 3.75, "scale"); assert.equal(r.capped, true);
});

test("KE15 T is the knot's own tension else the stroke's: a knot without tension under S = 0.5 gives (50,0): 50 / (0.5 * 100) = 1; under S = 0.25 gives 2", () => {
  const k0: DragKnot = { at: [0, 0], dir: 0 };
  near(ok(unlk({ closed: false, tension: 0.5, knots: [k0, K1] }, 0, "out", [50, 0])).scale, 1, "S 0.5");
  near(ok(unlk({ closed: false, tension: 0.25, knots: [k0, K1] }, 0, "out", [50, 0])).scale, 2, "S 0.25");
});

test("KE15 turn is reduced to (-180, 180] as KE03: dir 300 and a = 90 gives -210 -> 150; a = 270 with dir 90 gives 180", () => {
  near(ok(unlk(withK(SQ, 0, { dir: 300 }), 0, "out", [0, 50])).turn, 150, "150");
  near(ok(unlk(withK(SQ, 0, { dir: 90 }), 0, "out", [0, -50])).turn, 180, "180");
});

test("KE15 wrap: out of the last knot and in of the first on a closed stroke give the base results (turn 0, scale 50 / (0.5 * 100) = 1 and 40 / (0.5 * 100) = 0.8)", () => {
  assert.deepEqual(unlk(W, 2, "out", [50, 0]), { ok: true, turn: 0, scale: 1, capped: false });
  assert.deepEqual(unlk(W, 0, "in", [100, 60]), { ok: true, turn: 0, scale: 0.8, capped: false });
});

test("KE15 other tangent: next knot's din = dir + in.turn (k1 dir 135, in turn -45 gives 90 and the same scale 1 as the base case)", () => {
  near(ok(unlk(withK(SQ, 1, { dir: 135, in: { turn: -45 } }), 0, "out", [50, 0])).scale, 1, "din 90");
});

// ================================================================ KE17 refusals (errors, never a throw)
test("KE17.1 to equals K.at: refused, locked and unlocked, naming that the handle has no direction there", () => {
  for (const e of [bad(lock(SQ, 0, "out", [0, 0])), bad(unlk(SQ, 0, "out", [0, 0])), bad(lock(SQ, 1, "in", [100, 100])), bad(unlk(SQ, 1, "in", [100, 100]))])
    assert.match(e, /direction|knot|dropped/i, e);
});

test("KE17.2 no such side: in on the first knot, out on the last knot of an open stroke; an index that is not a knot (-1, 2, 1.5, NaN)", () => {
  for (const r of [lock(SQ, 0, "in", [-5, 0]), lock(SQ, 1, "out", [150, 100]), unlk(SQ, 0, "in", [-5, 0]), unlk(SQ, 1, "out", [150, 100])])
    assert.match(bad(r), /in|out|side|first|last|segment/i);
  for (const i of [-1, 2, 1.5, Number.NaN]) {
    assert.match(bad(lock(SQ, i, "out", [50, 0])), /knot|index/i, `locked ${i}`);
    assert.match(bad(unlk(SQ, i, "out", [50, 0])), /knot|index/i, `unlocked ${i}`);
  }
});

test("KE17.2 on a closed stroke both sides exist everywhere (no refusal for in of the first, out of the last)", () => {
  ok(lock(W, 0, "in", [100, 60])); ok(lock(W, 2, "out", [50, 0])); ok(unlk(W, 0, "in", [100, 60])); ok(unlk(W, 2, "out", [50, 0]));
});

test("KE17.3 d is 0: the next knot on the same point: refused, locked and unlocked, saying the segment has no length", () => {
  const s: DragStroke = { closed: false, tension: 0.5, knots: [K0, { at: [0, 0], dir: 90 }] };
  for (const e of [bad(lock(s, 0, "out", [50, 0])), bad(unlk(s, 0, "out", [50, 0])), bad(lock(s, 1, "in", [-50, 0]))])
    assert.match(e, /length|coincide|same|distance|0/i, e);
});

test("KE17.4 the fallback with S <= 0 is refused (S = 0 and S = -1), locked and unlocked; the message names the stroke tension", () => {
  for (const S of [0, -1]) {
    assert.match(bad(lock({ ...SQ, tension: S }, 0, "out", [0, 50])), /tension/i);
    assert.match(bad(unlk({ ...SQ, tension: S }, 0, "out", [0, 50])), /tension/i);
  }
});

test("KE17.5 locked: c = 0 (the dragged side's scale 0) is refused, saying no tension changes the handle; the other side's scale 0 is fine", () => {
  assert.match(bad(lock(withK(SQ, 0, { out: { scale: 0 } }), 0, "out", [50, 0])), /scale/i);
  assert.match(bad(lock(withK(SQ, 1, { in: { scale: 0 } }), 1, "in", [100, 60])), /scale/i);
  near(ok(lock(withK(SQ, 0, { in: { scale: 0 } }), 0, "out", [50, 0])).tension, 0.5, "other side");
});

test("KE17.5 unlocked: T = 0 (own tension 0, or the stroke's with none) is refused, saying no scale changes the handle; the side's own scale 0 is NOT a refusal", () => {
  assert.match(bad(unlk(withK(SQ, 0, { tension: 0 }), 0, "out", [50, 0])), /tension/i);
  const k0: DragKnot = { at: [0, 0], dir: 0 };
  assert.match(bad(unlk({ closed: false, tension: 0, knots: [k0, K1] }, 0, "out", [50, 0])), /tension/i);
  near(ok(unlk(withK(SQ, 0, { out: { scale: 0 } }), 0, "out", [50, 0])).scale, 1, "scale 0 on the side is replaced: 50 / (0.5 * 100) = 1");
});

test("KE17 the old refusals are gone: a drop where the handle used to start, and a knot tension of 0 on a locked drag, are no longer errors", () => {
  // locked, own tension 0: the tension is found from scratch (L / t = 0.5), no 'tension is 0' refusal.
  near(ok(lock(withK(SQ, 0, { tension: 0 }), 0, "out", [50, 0])).tension, 0.5, "locked, tension 0");
  // the drop point may be anywhere, including where an earlier handle ended: (50,0) and (0,0)+small are both fine.
  ok(lock(SQ, 0, "out", [1e-3, 0]));
});

test("KE17 refusals never throw: absurd input (NaN and Infinity drop points, empty stroke) comes back as an error object or a finite result", () => {
  for (const to of [[Number.NaN, 0], [Number.POSITIVE_INFINITY, 0], [0, Number.NEGATIVE_INFINITY]] as Pt[]) {
    assert.doesNotThrow(() => lock(SQ, 0, "out", to)); assert.doesNotThrow(() => unlk(SQ, 0, "out", to));
  }
  assert.doesNotThrow(() => lock({ closed: false, tension: 0.5, knots: [] }, 0, "out", [1, 1]));
  bad(lock({ closed: false, tension: 0.5, knots: [] }, 0, "out", [1, 1]));
});

// ================================================================ KE14 / KE15: rounding, purity, drift
test("KE14 tension is rounded to 3 decimals (L = 33, t = 100, c = 3: 33 / 300 = 0.11 exactly; L = 34.6: 0.1153333 -> 0.115); KE15 scale likewise", () => {
  const s = withK(SQ, 0, { out: { scale: 3 } });
  near(ok(lock(s, 0, "out", [34.6, 0])).tension, 0.115, "locked");
  near(ok(unlk(withK(SQ, 0, { tension: 0.3 }), 0, "out", [34.6, 0])).scale, 1.153, "unlocked: 34.6 / (0.3 * 100) = 1.15333");
});

test("drift: past the cap and back, the value for the back point is the KE14 value for that point, whatever came before", () => {
  const far = ok(lock(SQ, 0, "out", [400, 0]));
  assert.equal(far.capped, true); near(far.tension, 1.414, "far");
  // The editor writes `far` into the knot; the next drag starts from that written stroke.
  const written = withK(SQ, 0, { tension: far.tension });
  const back = ok(lock(written, 0, "out", [50, 0]));
  assert.deepEqual(back, { ok: true, dir: 0, tension: 0.5, capped: false });
  assert.deepEqual(back, ok(lock(SQ, 0, "out", [50, 0])), "same as from a fresh stroke");
});

test("drift, unlocked: past the cap and back gives the KE15 value for the back point (T = 0.4: scale 1.25 at (50,0)), whatever scale was written in between", () => {
  const s = withK(SQ, 0, { tension: 0.4 });
  const far = ok(unlk(s, 0, "out", [400, 0]));
  assert.equal(far.capped, true);
  const written = withK(s, 0, { out: { turn: far.turn, scale: far.scale } });
  assert.deepEqual(ok(unlk(written, 0, "out", [50, 0])), { ok: true, turn: 0, scale: 1.25, capped: false });
});

test("purity: the result depends only on the stroke and the drop point; the inputs are not mutated and repeated calls agree", () => {
  const frozen: DragStroke = Object.freeze({ closed: false, tension: 0.5, knots: Object.freeze([Object.freeze({ ...K0, out: Object.freeze({ turn: 10 }) }), Object.freeze({ ...K1 })]) }) as DragStroke;
  const before = JSON.stringify(frozen);
  const a = lock(frozen, 0, "out", [50, 3]);
  lock(frozen, 1, "in", [100, 60]); unlk(frozen, 0, "out", [0, 50]);
  const b = lock(frozen, 0, "out", [50, 3]);
  assert.deepEqual(a, b); assert.equal(JSON.stringify(frozen), before);
  ok(a);
});

// ================================================================ KE16 result shape
test("KE16 the ok results carry exactly ok, dir, tension, capped (locked) and ok, turn, scale, capped (unlocked)", () => {
  assert.deepEqual(Object.keys(ok(lock(SQ, 0, "out", [50, 0]))).sort(), ["capped", "dir", "ok", "tension"]);
  assert.deepEqual(Object.keys(ok(unlk(SQ, 0, "out", [50, 0]))).sort(), ["capped", "ok", "scale", "turn"]);
});

test("KE16 a refusal is { ok: false, error } and nothing else", () => {
  const r = lock(SQ, 0, "out", [0, 0]);
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(r).sort(), ["error", "ok"]);
});

// ================================================================ KE18 snapping a capped drag
const T05 = { angleStep: 15, tensionStep: 0.05 };
const snapH = (tension: number, capped: boolean, dir = 0) => ok(fn(api.snapHandleDrag, "snapHandleDrag")({ ok: true, dir, tension, capped }, T05));

test("KE18 uncapped snaps to the NEAREST step as before: 0.53 -> 0.55 (10.6 steps), 0.52 -> 0.5 (10.4), 0.5 -> 0.5; capped false is passed through", () => {
  assert.deepEqual(snapH(0.53, false), { ok: true, dir: 0, tension: 0.55, capped: false });
  near(snapH(0.52, false).tension, 0.5, "0.52"); near(snapH(0.5, false).tension, 0.5, "0.5");
});

test("KE18 capped snaps UP to the smallest step multiple at or above: 1.414 -> 1.45 (28.28 steps up to 29); 0.52 -> 0.55 (where nearest would give 0.5); capped true is passed through", () => {
  assert.deepEqual(snapH(1.414, true), { ok: true, dir: 0, tension: 1.45, capped: true });
  near(snapH(0.52, true).tension, 0.55, "0.52 up");
  assert.equal(snapH(0.52, true).capped, true);
});

test("KE18 capped already on a step stays (never nudged up by floating point): 0.15, 0.35, 0.45, 0.55, 0.75, 1.45, 2.95 stay", () => {
  for (const v of [0.15, 0.35, 0.45, 0.55, 0.75, 1.45, 2.95]) near(snapH(v, true).tension, v, `capped ${v}`);
});

test("KE18 capped never below one step: 0.001 -> 0.05, 0 -> 0.05, 0.049 -> 0.05", () => {
  for (const v of [0.001, 0, 0.049]) near(snapH(v, true).tension, 0.05, `capped ${v}`);
});

test("KE18 uncapped never below one step: 0.01 -> 0.05, 0 -> 0.05 (as before)", () => {
  for (const v of [0.01, 0]) near(snapH(v, false).tension, 0.05, `uncapped ${v}`);
});

test("KE18 with a coarser step (0.25) capped 1.414 -> 1.5, uncapped 1.414 -> 1.5 (5.66 steps -> 6) and uncapped 1.3 -> 1.25, capped 1.3 -> 1.5", () => {
  const snap = fn(api.snapHandleDrag, "snapHandleDrag");
  const s = { angleStep: 15, tensionStep: 0.25 };
  near(ok(snap({ ok: true, dir: 0, tension: 1.414, capped: true }, s)).tension, 1.5, "capped 1.414");
  near(ok(snap({ ok: true, dir: 0, tension: 1.3, capped: false }, s)).tension, 1.25, "uncapped 1.3");
  near(ok(snap({ ok: true, dir: 0, tension: 1.3, capped: true }, s)).tension, 1.5, "capped 1.3");
});

test("KE18 the dir snaps as before whether or not the drag is capped (20 -> 15, 23 -> 30 at step 15)", () => {
  near(snapH(1, true, 20).dir, 15, "capped 20"); near(snapH(1, false, 23).dir, 30, "uncapped 23");
});

test("KE18 a refused drag passes through unchanged, even with bad steps", () => {
  const snap = fn(api.snapHandleDrag, "snapHandleDrag");
  const r: Drag = { ok: false, error: "The handle was dropped on its knot, so it has no direction." };
  assert.deepEqual(snap(r, T05), r);
  assert.deepEqual(snap(r, { angleStep: 0, tensionStep: Number.NaN }), r);
});

const snapC = (turn: number, scale: number, capped: boolean, scaleStep = 0.05) => ok(fn(api.snapCornerDrag, "snapCornerDrag")({ ok: true, turn, scale, capped }, { angleStep: 15, scaleStep }));

test("KE18 corner: an uncapped scale snaps to the nearest step (3.52 -> 3.5), a capped one UP (3.52 -> 3.55); capped is passed through", () => {
  assert.deepEqual(snapC(20, 3.52, false), { ok: true, turn: 15, scale: 3.5, capped: false });
  assert.deepEqual(snapC(20, 3.52, true), { ok: true, turn: 15, scale: 3.55, capped: true });
});

test("KE18 corner: capped already on a step stays (0.15, 0.35, 0.45, 0.75, 3.55); capped never below one step (0 -> 0.05, 0.001 -> 0.05)", () => {
  for (const v of [0.15, 0.35, 0.45, 0.75, 3.55]) near(snapC(0, v, true).scale, v, `capped ${v}`);
  for (const v of [0, 0.001]) near(snapC(0, v, true).scale, 0.05, `capped ${v}`);
});

test("KE18 corner: capped with step 0.25: 3.536 -> 3.75 (14.14 steps up to 15), and 3.5 stays", () => {
  near(snapC(0, 3.536, true, 0.25).scale, 3.75, "3.536"); near(snapC(0, 3.5, true, 0.25).scale, 3.5, "3.5");
});

test("KE18 corner: turn snaps as before whether or not capped (and stays in (-180, 180]): 175 -> 180, -175 -> 180", () => {
  near(snapC(175, 1, true).turn, 180, "175"); near(snapC(-175, 1, false).turn, 180, "-175");
});

test("KE18 corner: a refused drag passes through unchanged", () => {
  const snap = fn(api.snapCornerDrag, "snapCornerDrag");
  const r: CornerDrag = { ok: false, error: "The handle was dropped on its knot, so it has no direction." };
  assert.deepEqual(snap(r, { angleStep: 15, scaleStep: 0.05 }), r);
});

test("KE18 end to end: a drop past the cap at (150,0) is 1.414 capped; snapped up it is 1.45, and a drop at (140,0) is 1.4 uncapped, snapped 1.4", () => {
  const snap = fn(api.snapHandleDrag, "snapHandleDrag");
  assert.deepEqual(snap(lock(SQ, 0, "out", [150, 0]), T05), { ok: true, dir: 0, tension: 1.45, capped: true });
  assert.deepEqual(snap(lock(SQ, 0, "out", [140, 0]), T05), { ok: true, dir: 0, tension: 1.4, capped: false });
});
