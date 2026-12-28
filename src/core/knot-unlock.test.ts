// Independent tests for issue #141 (editor: unlock tangents, corner turn/scale drags, Make smooth), core laws KE01 to KE07.
// Written from the issue's contract, SPEC.md sections 5 and 6 (Corner knots) and docs/LAWS.md (Knot editing), without the new code.
// Every expected value is the contract text or hand arithmetic shown in a comment; nothing was computed by running code.
// Reference formulas (oracles written from the contract's definitions, never from the implementation):
//   reduce360(x) in [0, 360); reduceHalf(x) in (-180, 180]; round3 = 3 decimals.
//   KE02: dir = reduce360(a - turn of the dragged side), a = angle of (to - at) for out, of (at - to) for in; tension = t * |to-at| / |from-at|.
//   KE03: turn = reduceHalf(a - dir); scale = (side scale, else 1) * |to-at| / |from-at|; both at 3 decimals; -0 is 0, -180 is 180.
//   KE04: turn = reduceHalf(nearest multiple of angleStep, ties up); scale = max(step, nearest multiple of scaleStep, ties up).
//
// READINGS (choices the contract does not settle word for word; each is marked `// READING:` where used):
//   R1 (KE03) "reduced to (-180, 180], at 3 decimals; -180 becomes 180" is read as: the final 3-decimal value lies in (-180, 180],
//      so a raw -179.9996 (which rounds to -180) is returned as 180.
//   R2 (KE05) A field added inside an existing flow map goes after that map's last pair, as `, scale: 2`; inside an existing block map it
//      is a new line after the map's last pair at that map's key indent (as `tension` is added to a knot today).
//   R3 (KE05) "block knot: a new line at the knot's indent" is read as ONE line `<indent>out: ...`. The test checks one inserted line at
//      the knot's indent that starts with `out:` / `in:` and parses to the given fields, not its exact spelling.
//   R4 (KE05) A side edit with no fields (`in: {}`) writes nothing (an empty map is a load error, SPEC section 5).
//   R5 (KE05) When a new map gets both fields, either order (turn, scale or scale, turn) is accepted.
//   R6 (KE05) For a block knot whose last pair is a nested block map, the new `in`/`out` line goes after the nested map's last line.
//   R7 (KE02) "reduced to [0, 360) at 3 decimals" as today: a raw -0.0004 gives 0 (359.9996 rounds to 360, which is 0).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";
import { inspectGlyph } from "./inspect.ts";
import * as ke from "./knotedit.ts";

// ---------------------------------------------------------------- API as the tests expect it (the new names do not exist yet)
type Pt = readonly [number, number];
interface Side { turn?: number; scale?: number }
type Result = { ok: true; source: string } | { ok: false; errors: string[] };
type Drag = { ok: true; dir: number; tension: number } | { ok: false; error: string };
type CornerDrag = { ok: true; turn: number; scale: number } | { ok: false; error: string };
interface Edit { dir?: number; tension?: number; in?: Side; out?: Side; smooth?: boolean }
type KnotArg = { at: Pt; dir: number; tension: number; in?: Side; out?: Side };
const api = ke as unknown as {
  dragHandle: (k: KnotArg, side: "in" | "out", from: Pt, to: Pt) => Drag;
  snapHandleDrag: (d: Drag, s: { angleStep: number; tensionStep: number }) => Drag;
  dragCornerHandle: (k: KnotArg, side: "in" | "out", from: Pt, to: Pt) => CornerDrag;
  snapCornerDrag: (d: CornerDrag, s: { angleStep: number; scaleStep: number }) => CornerDrag;
  SCALE_STEP: unknown;
  planKnotHandleEdit: (s: string, g: string, i: string, k: number, e: Edit, c: { values: Record<string, number> }) => Result;
};
const fn = <T>(f: T, name: string): T => { if (typeof f !== "function") throw new Error(`${name} is not exported from knotedit.ts`); return f; };

const TOL = 1e-9;
const near = (got: number | undefined, want: number, what: string) => assert.ok(got !== undefined && Math.abs(got - want) <= TOL, `${what}: expected ${want}, got ${got}`);
const round3 = (x: number) => Math.round(x * 1000) / 1000;
const reduce360 = (x: number) => ((x % 360) + 360) % 360;
const reduceHalf = (x: number) => { const r = reduce360(x); return r > 180 ? r - 360 : r; };
const rad = (d: number) => (d * Math.PI) / 180;
/** The point at distance `len` from `at` in direction `deg`. */
const polar = (at: Pt, deg: number, len: number): Pt => [at[0] + len * Math.cos(rad(deg)), at[1] + len * Math.sin(rad(deg))];
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

// ================================================================ KE01 inspect carries in/out as placed (whole pipeline)
interface F { path: string; text: string }
interface Diag { severity: "error" | "warning"; message: string }
const core = raw as unknown as {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  format(d: Diag): string;
};
type IKnot = { name?: string; in?: Side; out?: Side; handleIn?: Pt; handleOut?: Pt };
const inspect = inspectGlyph as unknown as (b: object, glyph: string, master: string) => { instances: { id: string; knots: IKnot[] }[]; diagnostics: Diag[] };
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) =>
  readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort()
    .map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") })));
assert.ok(SAMPLE.length > 0, "vacuous: no sample files");
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const part = (name: string, body: string): F => ({ path: `parts/${name}.yaml`, text: hdr("Part", name) + "  params: {}\n" + body });
const PARTS: F[] = [
  { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
  // k1: in scale only, out turn only (400, not reduced); k2: both turns; k3: a formula turn 10 / 3; k0, k4: plain.
  part("uk", "  curve:\n    tension: 0.5\n    knots:\n"
    + "      - { name: k0, at: [0, 0], dir: 0, width: u }\n"
    + "      - { name: k1, at: [10 * u, 0], dir: 0, width: u, in: { scale: 0.8 }, out: { turn: 400 } }\n"
    + "      - { name: k2, at: [20 * u, 5 * u], dir: 180, width: u, in: { turn: -170 }, out: { turn: 170 } }\n"
    + "      - { name: k3, at: [30 * u, 0], dir: 0, width: u, in: { turn: 10 / 3 } }\n"
    + "      - { name: k4, at: [40 * u, 0], dir: 0, width: u }\n"),
  // A 90 degree corner: dir 45, in turn -45, out turn 45.
  part("uc", "  curve:\n    tension: 0.55\n    knots:\n"
    + "      - { name: a, at: [0, 0], dir: 0, width: 2 * u }\n"
    + "      - { name: corner, at: [10 * u, 0], dir: 45, width: 2 * u, in: { turn: -45 }, out: { turn: 45 } }\n"
    + "      - { name: c, at: [10 * u, 10 * u], dir: 90, width: 2 * u }\n"),
];
function boundOf(use: string[]): object {
  const text = hdr("Glyph", "zu") + "  use:\n" + use.map((u) => `    - ${u}\n`).join("") + "  spacing: { left: straight, right: straight }\n";
  const swap = (fs: F[], path: string, a: string, b: string) => fs.map((f) => (f.path === path ? (assert.ok(f.text.includes(a), `stale edit ${a}`), { ...f, text: f.text.replace(a, b) }) : f));
  let files: F[] = [...SAMPLE, ...PARTS, { path: "glyphs/zu.yaml", text }];
  files = swap(files, "fonts/first-slice.yaml", ", s, v]", ", s, v, zu]");
  files = swap(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, pl]");
  const l = core.load(files, SCHEMA);
  assert.ok(l.project, "load: " + l.diagnostics.map((d) => core.format(d)).join("\n"));
  const b = core.bind(l.project!, "first-slice");
  assert.deepEqual(b.diagnostics.filter((d) => d.severity === "error").map((d) => core.format(d)), [], "the test input must bind");
  return b.bound!;
}
const inspectedKnots = (use: string[]) => {
  const r = inspect(boundOf(use), "zu", "regular");
  assert.deepEqual(r.diagnostics.filter((d) => d.severity === "error").map((d) => core.format(d)), [], "the test glyph must have no error");
  assert.ok(r.instances.length > 0, "vacuous: no instance");
  return r.instances[0]!.knots;
};
const sideNear = (got: Side | undefined, want: Side, what: string) => {
  assert.ok(got, `${what}: missing`);
  assert.deepEqual(Object.keys(got!).sort(), Object.keys(want).sort(), `${what}: only the fields given`);
  for (const k of Object.keys(want) as (keyof Side)[]) near(got![k], want[k]!, `${what}.${k}`);
};

test("KE01: InspectedKnot has in/out only when given, with only the fields given, evaluated as placed (turn not reduced)", () => {
  const k = inspectedKnots(["{ id: t, part: uk }"]);
  assert.deepEqual(k.map((x) => x.name), ["k0", "k1", "k2", "k3", "k4"]);
  for (const i of [0, 4]) { assert.equal(has(k[i]!, "in"), false, `k${i} in`); assert.equal(has(k[i]!, "out"), false, `k${i} out`); }
  sideNear(k[1]!.in, { scale: 0.8 }, "k1 in");
  sideNear(k[1]!.out, { turn: 400 }, "k1 out (400 stays 400)");
  sideNear(k[2]!.in, { turn: -170 }, "k2 in");
  sideNear(k[2]!.out, { turn: 170 }, "k2 out");
  sideNear(k[3]!.in, { turn: 3.333333333 }, "k3 in (10 / 3 to 9 decimals, K12)");
  assert.equal(has(k[3]!, "out"), false, "k3 out");
});

test("KE01: handleIn and handleOut are still there on a corner knot (unchanged from #138)", () => {
  const k = inspectedKnots(["{ id: t, part: uc }"]);
  assert.ok(k[1]!.handleIn && k[1]!.handleOut, "corner has both handles");
  sideNear(k[1]!.in, { turn: -45 }, "corner in");
  sideNear(k[1]!.out, { turn: 45 }, "corner out");
});

test("KE01: in/out are the placed values: a horizontal flip negates every turn (K10): in 45, out -45", () => {
  const k = inspectedKnots(["{ id: t, part: uc, flip: horizontal }"]);
  sideNear(k[1]!.in, { turn: 45 }, "flipped in");
  sideNear(k[1]!.out, { turn: -45 }, "flipped out");
  for (const i of [0, 2]) assert.equal(has(k[i]!, "in") || has(k[i]!, "out"), false, `knot ${i} stays plain`);
});

test("KE01: a glyph's own with.knots carry their in/out into the inspection (kb: in turn 10, out scale 1.5)", () => {
  const k = inspectedKnots(["{ id: s, part: spline, with: { knots: [{ name: ka, at: [0, 0], dir: 0, width: u }, { name: kb, at: [10 * u, 0], dir: 0, width: u, in: { turn: 10 }, out: { scale: 1.5 } }, { name: kc, at: [20 * u, 0], dir: 0, width: u }] } }"]);
  const kb = k.find((x) => x.name === "kb");
  assert.ok(kb, "knot kb");
  sideNear(kb!.in, { turn: 10 }, "kb in");
  sideNear(kb!.out, { scale: 1.5 }, "kb out");
  for (const n of ["ka", "kc"]) { const x = k.find((y) => y.name === n)!; assert.equal(has(x, "in") || has(x, "out"), false, n); }
});

// ================================================================ KE02 locked drag
const K = { at: [10, 10] as Pt, dir: 0, tension: 0.5 };
const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => { assert.equal(r.ok, true, "expected ok, got " + JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
const drag = (k: KnotArg, side: "in" | "out", from: Pt, to: Pt) => ok(api.dragHandle(k, side, from, to));

test("KE02 out: a = 90 (dropped straight above), out turn 30: dir = 90 - 30 = 60; tension 0.5 * 20 / 10 = 1", () => {
  const r = drag({ ...K, out: { turn: 30 } }, "out", [20, 10], [10, 30]);
  near(r.dir, 60, "dir"); near(r.tension, 1, "tension");
});

test("KE02 in: a = angle of (at - to); to (-10,10): at - to = (20, 0), a = 0; in turn -30: dir = 0 - (-30) = 30; tension 0.5 * 20 / 10 = 1", () => {
  const r = drag({ ...K, in: { turn: -30 } }, "in", [0, 10], [-10, 10]);
  near(r.dir, 30, "dir"); near(r.tension, 1, "tension");
});

test("KE02: only the dragged side's turn counts", () => {
  // in drag to (10,0): at - to = (0, 10), a = 90; the in side has no turn, so dir 90 (not 90 - 30 = 60).
  near(drag({ ...K, out: { turn: 30 } }, "in", [0, 10], [10, 0]).dir, 90, "in drag ignores out.turn");
  // out drag to (10,30): a = 90; the out side has no turn, so dir 90 (not 120).
  near(drag({ ...K, in: { turn: -30 } }, "out", [20, 10], [10, 30]).dir, 90, "out drag ignores in.turn");
  // both sides given: out drag uses out.turn 50: 90 - 50 = 40; in drag (a = 90) uses in.turn -20: 90 + 20 = 110.
  const both = { ...K, in: { turn: -20 }, out: { turn: 50 } };
  near(drag(both, "out", [20, 10], [10, 30]).dir, 40, "both, out");
  near(drag(both, "in", [0, 10], [10, 0]).dir, 110, "both, in");
});

test("KE02: dir is reduced to [0, 360): a 45 with out turn 100 is -55 -> 305; a 315 with out turn -100 is 415 -> 55", () => {
  near(drag({ ...K, out: { turn: 100 } }, "out", [20, 10], [20, 20]).dir, 305, "-55");
  near(drag({ ...K, out: { turn: -100 } }, "out", [20, 10], [20, 0]).dir, 55, "415");
});

test("KE02: dir at 3 decimals: vector (3,1) is 18.43494882 deg; out turn 0.1 gives 18.33494882 -> 18.335", () => {
  near(drag({ ...K, out: { turn: 0.1 } }, "out", [20, 10], [13, 11]).dir, 18.335, "dir");
});

test("KE02 READING R7: a = 0 with out turn 0.0004 is -0.0004, reduced 359.9996, rounded 360 -> 0 (never 360, never -0)", () => {
  // READING: as today's dir rule (reduce, round to 3 decimals, 360 becomes 0).
  const r = drag({ ...K, out: { turn: 0.0004 } }, "out", [20, 10], [30, 10]);
  assert.ok(Object.is(r.dir, 0), `expected 0, got ${r.dir}`);
});

test("KE02 law: for every angle and turn, dir = reduce360(a - turn) and tension = t * |to-at| / |from-at| (both sides)", () => {
  let n = 0;
  for (const side of ["in", "out"] as const)
    for (const turn of [-179, -90, -30, 0, 30, 90, 180, 250])
      for (let theta = 0; theta < 360; theta += 7) {
        // out: to = at + 15 * unit(theta), so a = theta. in: to = at - 15 * unit(theta), so at - to points along theta and a = theta.
        const to = side === "out" ? polar(K.at, theta, 15) : polar(K.at, theta + 180, 15);
        const from = side === "out" ? polar(K.at, 0, 10) : polar(K.at, 180, 10);
        const r = drag({ ...K, [side]: { turn } }, side, from, to);
        const want = reduce360(theta - turn);
        assert.ok(r.dir >= 0 && r.dir < 360, `${side} ${turn} ${theta}: dir ${r.dir} out of [0,360)`);
        near(r.dir, want, `${side} turn ${turn} theta ${theta}`);
        near(r.tension, 0.75, `${side} tension 0.5 * 15 / 10`);
        n++;
      }
  assert.ok(n > 400, "vacuous");
});

test("KE02 law: a smooth knot behaves exactly as today: no in/out, empty in/out, turn 0, or scales only all give dir = a", () => {
  for (const side of ["in", "out"] as const)
    for (let theta = 0; theta < 360; theta += 11) {
      const to = side === "out" ? polar(K.at, theta, 12) : polar(K.at, theta + 180, 12);
      const from = side === "out" ? polar(K.at, 0, 10) : polar(K.at, 180, 10);
      const plain = drag(K, side, from, to);
      near(plain.dir, reduce360(theta), `${side} ${theta} plain dir`);
      near(plain.tension, 0.6, `${side} ${theta} plain tension 0.5 * 12 / 10`);
      for (const extra of [{ in: {}, out: {} }, { in: { turn: 0 }, out: { turn: 0 } }, { in: { scale: 3 }, out: { scale: 0.2 } }])
        assert.deepEqual(drag({ ...K, ...extra }, side, from, to), plain, `${side} ${theta} ${JSON.stringify(extra)}`);
    }
});

test("KE02: refusals are as today: dropped on the knot, started on the knot, tension 0 (also on a corner knot)", () => {
  const c = { ...K, in: { turn: -30 }, out: { turn: 30 } };
  for (const r of [api.dragHandle(c, "out", [20, 10], [10, 10]), api.dragHandle(c, "out", [10, 10], [20, 20]), api.dragHandle({ ...c, tension: 0 }, "out", [20, 10], [30, 10])]) {
    assert.equal(r.ok, false);
    if (!r.ok) assert.ok(typeof r.error === "string" && r.error.length > 0);
  }
});

test("KE02 snap: out turn 30, a = 80 gives raw 50 -> 50/15 = 3.33 -> 45 (the handle then sits at 45 + 30 = 75); tension stays 0.5", () => {
  const r = api.snapHandleDrag(drag({ ...K, out: { turn: 30 } }, "out", [20, 10], polar(K.at, 80, 10)), { angleStep: 15, tensionStep: 0.05 });
  assert.deepEqual(r, { ok: true, dir: 45, tension: 0.5 });
});

test("KE02 snap: in side, in turn -45, a = 100 gives raw 145 -> 145/15 = 9.67 -> 150; tension 0.5 * 13 / 10 = 0.65 stays 0.65", () => {
  // in: to = at + 13 * unit(280) = at - 13 * unit(100), so at - to points along 100.
  const r = api.snapHandleDrag(drag({ ...K, in: { turn: -45 } }, "in", polar(K.at, 180, 10), polar(K.at, 280, 13)), { angleStep: 15, tensionStep: 0.05 });
  assert.equal(r.ok, true);
  if (r.ok) { near(r.dir, 150, "dir"); near(r.tension, 0.65, "tension"); }
});

// ================================================================ KE03 unlocked drag
const cdrag = (k: KnotArg, side: "in" | "out", from: Pt, to: Pt) => ok(fn(api.dragCornerHandle, "dragCornerHandle")(k, side, from, to));

test("KE03 out: dir 0, a = 90, length 20 from 10: turn 90, scale (no scale: 1) * 2 = 2", () => {
  const r = cdrag(K, "out", [20, 10], [10, 30]);
  near(r.turn, 90, "turn"); near(r.scale, 2, "scale");
});

test("KE03 out: dir 45, a = 0: turn = 0 - 45 = -45", () => {
  near(cdrag({ ...K, dir: 45 }, "out", [20, 10], [30, 10]).turn, -45, "turn");
});

test("KE03 in: a = angle of (at - to): to (10,0) gives at - to = (0,10), a = 90; dir 0: turn 90", () => {
  near(cdrag(K, "in", [0, 10], [10, 0]).turn, 90, "turn");
});

test("KE03: turn reduced to (-180, 180]: a 270 dir 0 -> -90; a 90 dir 300 -> -210 -> 150; a 200 dir 0 -> -160; a 350 dir 10 -> -20; a 10 dir 350 -> 20", () => {
  near(cdrag(K, "out", [20, 10], polar(K.at, 270, 10)).turn, -90, "270");
  near(cdrag({ ...K, dir: 300 }, "out", [20, 10], polar(K.at, 90, 10)).turn, 150, "-210");
  near(cdrag(K, "out", [20, 10], polar(K.at, 200, 10)).turn, -160, "200");
  near(cdrag({ ...K, dir: 10 }, "out", [20, 10], polar(K.at, 350, 10)).turn, -20, "340");
  near(cdrag({ ...K, dir: 350 }, "out", [20, 10], polar(K.at, 10, 10)).turn, 20, "-340");
});

test("KE03: -180 becomes 180: a 270 dir 90 (180) and a 90 dir 270 (-180) both give 180; a 180 dir 0 gives 180", () => {
  near(cdrag({ ...K, dir: 90 }, "out", [20, 10], [10, 0]).turn, 180, "180");
  near(cdrag({ ...K, dir: 270 }, "out", [20, 10], [10, 20]).turn, 180, "-180");
  near(cdrag(K, "out", [20, 10], [0, 10]).turn, 180, "a 180");
});

test("KE03 READING R1: a 180, dir 359.9996: raw -179.9996 rounds to -180 at 3 decimals, returned as 180; dir 0.0004: 179.9996 -> 180", () => {
  // READING: the final 3-decimal value lies in (-180, 180].
  near(cdrag({ ...K, dir: 359.9996 }, "out", [20, 10], [0, 10]).turn, 180, "-179.9996");
  near(cdrag({ ...K, dir: 0.0004 }, "out", [20, 10], [0, 10]).turn, 180, "179.9996");
});

test("KE03: -0 is 0: a 0, dir 0.0001 gives -0.0001, rounded -0, returned as +0; a 0 dir 0 gives +0", () => {
  const a = cdrag({ ...K, dir: 0.0001 }, "out", [20, 10], [30, 10]).turn;
  assert.ok(Object.is(a, 0), `expected +0, got ${Object.is(a, -0) ? "-0" : a}`);
  const b = cdrag(K, "out", [20, 10], [30, 10]).turn;
  assert.ok(Object.is(b, 0), `expected +0, got ${Object.is(b, -0) ? "-0" : b}`);
});

test("KE03: turn at 3 decimals: vector (3,1) is 18.43494882 deg; dir 0 -> 18.435", () => {
  near(cdrag(K, "out", [20, 10], [13, 11]).turn, 18.435, "turn");
});

test("KE03 law: for every a and dir, turn = reduceHalf(a - dir), always in (-180, 180] (both sides)", () => {
  let n = 0;
  for (const side of ["in", "out"] as const)
    for (const dir of [0, 45, 90, 179, 180, 270, 300, 359])
      for (let theta = 0; theta < 360; theta += 13) {
        const to = side === "out" ? polar(K.at, theta, 10) : polar(K.at, theta + 180, 10);
        const from = side === "out" ? polar(K.at, 0, 10) : polar(K.at, 180, 10);
        const r = cdrag({ ...K, dir }, side, from, to);
        assert.ok(r.turn > -180 && r.turn <= 180, `${side} dir ${dir} theta ${theta}: turn ${r.turn} out of (-180, 180]`);
        near(r.turn, reduceHalf(theta - dir), `${side} dir ${dir} theta ${theta}`);
        near(r.scale, 1, `${side} scale 1 * 10 / 10`);
        n++;
      }
  assert.ok(n > 400, "vacuous");
});

test("KE03: scale = (the side's scale, else 1) * |to-at| / |from-at| at 3 decimals; the knot's tension does not enter", () => {
  // from length 10, to length 15: ratio 1.5.
  near(cdrag(K, "out", [20, 10], [25, 10]).scale, 1.5, "no scale: 1 * 1.5");
  near(cdrag({ ...K, out: { scale: 2 } }, "out", [20, 10], [25, 10]).scale, 3, "2 * 1.5");
  near(cdrag({ ...K, tension: 0.8, out: { scale: 2 } }, "out", [20, 10], [25, 10]).scale, 3, "tension 0.8: still 3");
  near(cdrag({ ...K, out: { turn: 40 } }, "out", [20, 10], [25, 10]).scale, 1.5, "turn only: scale 1 * 1.5");
  // (3,1): |to-at| = sqrt(10) = 3.16227766; / 10 = 0.316227766 -> 0.316; with scale 0.5: 0.158113883 -> 0.158.
  near(cdrag(K, "out", [20, 10], [13, 11]).scale, 0.316, "sqrt(10)/10");
  near(cdrag({ ...K, out: { scale: 0.5 } }, "out", [20, 10], [13, 11]).scale, 0.158, "0.5 sqrt(10)/10");
});

test("KE03: the in drag uses in.scale, the out drag out.scale (in 3, out 7; ratio 2: in 6, out 14)", () => {
  const k = { ...K, in: { scale: 3 }, out: { scale: 7 } };
  near(cdrag(k, "in", [0, 10], [-10, 10]).scale, 6, "in");
  near(cdrag(k, "out", [20, 10], [30, 10]).scale, 14, "out");
});

test("KE03: four refusals, each a non-empty message and never a throw: to on the knot, from on the knot, tension 0, the side's scale 0", () => {
  const d = fn(api.dragCornerHandle, "dragCornerHandle");
  const cases: [string, CornerDrag][] = [
    ["to on the knot", d(K, "out", [20, 10], [10, 10])],
    ["from on the knot", d(K, "out", [10, 10], [20, 20])],
    ["tension 0", d({ ...K, tension: 0 }, "out", [20, 10], [30, 10])],
    ["out scale 0", d({ ...K, out: { scale: 0 } }, "out", [20, 10], [30, 10])],
    ["in scale 0", d({ ...K, in: { scale: 0, turn: 10 } }, "in", [0, 10], [-10, 10])],
  ];
  for (const [what, r] of cases) {
    assert.equal(r.ok, false, what);
    if (!r.ok) assert.ok(typeof r.error === "string" && r.error.trim().length > 0, what);
  }
});

test("KE03: only the dragged side's scale 0 refuses: out scale 0 with an in drag is fine (scale 1 * 2 = 2)", () => {
  near(cdrag({ ...K, out: { scale: 0 } }, "in", [0, 10], [-10, 10]).scale, 2, "in drag");
});

// ================================================================ KE04 snapping an unlocked drag
const snapC = (turn: number, scale: number, angleStep = 15, scaleStep = 0.05) => ok(fn(api.snapCornerDrag, "snapCornerDrag")({ ok: true, turn, scale }, { angleStep, scaleStep }));

test("KE04: SCALE_STEP is 0.05", () => {
  assert.equal(api.SCALE_STEP, 0.05);
});

test("KE04: turn snaps to the nearest multiple of the step: 20 -> 15, 23 -> 30, -20 -> -15, -23 -> -30; step 5: 22 -> 20; step 45: 30 -> 45", () => {
  near(snapC(20, 1).turn, 15, "20");
  near(snapC(23, 1).turn, 30, "23");
  near(snapC(-20, 1).turn, -15, "-20");
  near(snapC(-23, 1).turn, -30, "-23");
  near(snapC(22, 1, 5).turn, 20, "22 step 5");
  near(snapC(30, 1, 45).turn, 45, "30 step 45");
});

test("KE04: ties go up: 7.5 -> 15; -7.5 -> 0 (-0.5 steps, up is 0); -22.5 -> -15 (-1.5 up is -1); -22.6 -> -30", () => {
  near(snapC(7.5, 1).turn, 15, "7.5");
  near(snapC(-7.5, 1).turn, 0, "-7.5");
  near(snapC(-22.5, 1).turn, -15, "-22.5");
  near(snapC(-22.6, 1).turn, -30, "-22.6");
});

test("KE04: reduced to (-180, 180] after snapping: 175 -> 180; -175 -> -180 -> 180; 172.5 (tie up) -> 180; -172.5 -> -165; step 45: -160 -> -180 -> 180", () => {
  near(snapC(175, 1).turn, 180, "175");
  near(snapC(-175, 1).turn, 180, "-175");
  near(snapC(172.5, 1).turn, 180, "172.5");
  near(snapC(-172.5, 1).turn, -165, "-172.5");
  near(snapC(-160, 1, 45).turn, 180, "-160 step 45");
});

test("KE04 law: for turns across (-180, 180] and steps 5, 15, 45, the result is reduceHalf(nearest multiple, ties up) and lies in (-180, 180]", () => {
  let n = 0;
  for (const step of [5, 15, 45])
    for (let t = -179.5; t <= 180; t += 0.5) {
      const r = snapC(t, 1, step);
      assert.ok(r.turn > -180 && r.turn <= 180, `${t} step ${step}: ${r.turn}`);
      near(r.turn, reduceHalf(Math.floor(t / step + 0.5) * step), `${t} step ${step}`);
      n++;
    }
  assert.ok(n > 1000, "vacuous");
});

test("KE04: scale snaps to the nearest multiple of the step (1.237 -> 1.25, 2 -> 2, 0.58 -> 0.6), ties up (step 0.25: 0.375 -> 0.5, 0.874 -> 0.75)", () => {
  near(snapC(0, 1.237).scale, 1.25, "1.237");
  near(snapC(0, 2).scale, 2, "2");
  near(snapC(0, 0.58).scale, 0.6, "0.58");
  near(snapC(0, 0.375, 15, 0.25).scale, 0.5, "0.375 tie");
  near(snapC(0, 0.874, 15, 0.25).scale, 0.75, "0.874");
});

test("KE04: scale never below one step: 0.01 -> 0.05, 0 -> 0.05, 0.024 -> 0.05; step 0.25: 0.1 -> 0.25", () => {
  near(snapC(0, 0.01).scale, 0.05, "0.01");
  near(snapC(0, 0).scale, 0.05, "0");
  near(snapC(0, 0.024).scale, 0.05, "0.024");
  near(snapC(0, 0.1, 15, 0.25).scale, 0.25, "0.1 step 0.25");
});

test("KE04 law: scale = max(step, nearest multiple) for scales off the ties (k * 0.05 + 0.013 and + 0.037, k = 0..60)", () => {
  for (let k = 0; k <= 60; k++)
    for (const [off, up] of [[0.013, 0], [0.037, 1]] as const) {
      const s = k * 0.05 + off;
      near(snapC(0, s).scale, round3(Math.max(0.05, (k + up) * 0.05)), `scale ${s}`);
    }
});

test("KE04: a refused drag passes through unchanged, even with bad steps", () => {
  const snap = fn(api.snapCornerDrag, "snapCornerDrag");
  const bad: CornerDrag = { ok: false, error: "The handle was dropped on its knot, so it has no direction." };
  assert.deepEqual(snap(bad, { angleStep: 15, scaleStep: 0.05 }), bad);
  assert.deepEqual(snap(bad, { angleStep: 0, scaleStep: Number.NaN }), bad);
});

test("KE04: a bad step is an error naming the step value, as snapHandleDrag", () => {
  const snap = fn(api.snapCornerDrag, "snapCornerDrag");
  const good: CornerDrag = { ok: true, turn: 20, scale: 1 };
  const cases: [{ angleStep: number; scaleStep: number }, string][] = [
    [{ angleStep: 0, scaleStep: 0.05 }, "0"], [{ angleStep: -5, scaleStep: 0.05 }, "-5"], [{ angleStep: Number.NaN, scaleStep: 0.05 }, "NaN"],
    [{ angleStep: Number.POSITIVE_INFINITY, scaleStep: 0.05 }, "Infinity"], [{ angleStep: 15, scaleStep: 0 }, "0"],
    [{ angleStep: 15, scaleStep: -0.05 }, "-0.05"], [{ angleStep: 15, scaleStep: Number.NaN }, "NaN"],
  ];
  for (const [s, shown] of cases) {
    const r = snap(good, s);
    assert.equal(r.ok, false, JSON.stringify(s));
    if (!r.ok) assert.ok(r.error.includes(shown), `${r.error} should name ${shown}`);
  }
});

test("KE03 + KE04 together: dir 0, a = 100, length 13 from 10, out scale 2: raw turn 100, scale 2.6 -> snapped 105, 2.6", () => {
  // 100 / 15 = 6.67 -> 7 -> 105; 2 * 1.3 = 2.6, 2.6 / 0.05 = 52 -> 2.6.
  const raw0 = fn(api.dragCornerHandle, "dragCornerHandle")({ ...K, out: { scale: 2 } }, "out", [20, 10], polar(K.at, 100, 13));
  const r = ok(fn(api.snapCornerDrag, "snapCornerDrag")(raw0, { angleStep: 15, scaleStep: 0.05 }));
  near(r.turn, 105, "turn"); near(r.scale, 2.6, "scale");
});

// ================================================================ KE05 to KE07 writing in/out
// Flow knots (index: name): 0 start, 1 bend (in and out, plain numbers), 2 plain (tension last, no in/out), 3 locked (formulas),
// 4 mid (in between other pairs), 5 lead (out first), 6 end. ctx: corner_turn 20, half 0.5 (2 * half = 1).
const FLOW = `apiVersion: typemason/v1alpha1
kind: Glyph
metadata: { name: K }
spec:
  use:
    - id: s
      part: spline
      with:
        knots:
          # the start
          - { name: start, at: [0, 0], dir: 0, width: 10 }
          - { name: bend, at: [100, 0], dir: 45, width: 10, in: { turn: -45 }, out: { turn: 45, scale: 1.5 } } # corner
          - { name: plain, at: [200, 0], dir: 0, width: 10, tension: 0.4 }
          - { name: locked, at: [300, 0], dir: 0, width: 10, in: { turn: corner_turn, scale: 2 * half }, out: { scale: 0.8 } }
          - { name: mid, at: [350, 0], in: { turn: 5 }, dir: 0, width: 10 }
          - { out: { turn: 5 }, name: lead, at: [375, 0], dir: 0, width: 10 }
          - { name: end, at: [400, 0], dir: 0, width: 10 }
  spacing: { left: round, right: open }
`;
// Block knots: 0 start, 1 bend (in as a nested block map, out as a flow map), 2 plain (tension last), 3 deep (out a nested block map, last), 4 end.
const BLOCK = `apiVersion: typemason/v1alpha1
kind: Glyph
metadata: { name: B }
spec:
  use:
    - id: s
      part: spline
      with:
        knots:
          - name: start
            at: [0, 0]
            dir: 0
            width: 10
          - name: bend
            at: [100, 0]
            dir: 45
            width: 10
            in:
              turn: -45
            out: { turn: 45 }
          - name: plain
            at: [200, 0]
            dir: 0
            width: 10
            tension: 0.4
          - name: deep
            at: [300, 0]
            dir: 0
            width: 10
            out:
              turn: 30
              scale: 1.2
          - name: end
            at: [400, 0]
            dir: 0
            width: 10
  spacing: { left: round, right: open }
`;
const ctx = { values: { corner_turn: 20, half: 0.5 } };
const BEND = "- { name: bend, at: [100, 0], dir: 45, width: 10, in: { turn: -45 }, out: { turn: 45, scale: 1.5 } } # corner";
const PLAIN = "- { name: plain, at: [200, 0], dir: 0, width: 10, tension: 0.4 }";
const LOCKED = "- { name: locked, at: [300, 0], dir: 0, width: 10, in: { turn: corner_turn, scale: 2 * half }, out: { scale: 0.8 } }";
for (const s of [BEND, PLAIN, LOCKED]) assert.ok(FLOW.includes(s), `stale fixture: ${s}`);
const okSrc = (r: Result): string => { if (!r.ok) throw new Error("expected ok, got: " + r.errors.join(" | ")); return r.source; };
const errs = (r: Result): string[] => { assert.equal(r.ok, false, "expected errors, got ok"); assert.ok(!("source" in r), "a refused edit carries no source"); return (r as { errors: string[] }).errors; };
const fe = (k: number, e: Edit) => api.planKnotHandleEdit(FLOW, "K", "s", k, e, ctx);
const be = (k: number, e: Edit) => api.planKnotHandleEdit(BLOCK, "B", "s", k, e, ctx);
/** FLOW with one exact substring replaced (asserting it is there once). */
const flowWith = (a: string, b: string) => { assert.equal(FLOW.split(a).length, 2, `fixture must hold "${a}" once`); return FLOW.replace(a, b); };
const blockWith = (a: string, b: string) => { assert.equal(BLOCK.split(a).length, 2, `fixture must hold "${a}" once`); return BLOCK.replace(a, b); };
const knotsOf = (text: string) => (parse(text) as { spec: { use: { with: { knots: Record<string, unknown>[] } }[] } }).spec.use[0]!.with.knots;

// ---- KE05 flow
test("KE05 flow: a plain field is replaced in place (bend out turn 45 -> 60)", () => {
  assert.equal(okSrc(fe(1, { out: { turn: 60 } })), flowWith("out: { turn: 45, scale: 1.5 }", "out: { turn: 60, scale: 1.5 }"));
});
test("KE05 flow: a plain negative field is replaced (bend in turn -45 -> -30)", () => {
  assert.equal(okSrc(fe(1, { in: { turn: -30 } })), flowWith("in: { turn: -45 }", "in: { turn: -30 }"));
});
test("KE05 flow: scale replaced (bend out scale 1.5 -> 1.25), and both fields at once (out turn 90, scale 3)", () => {
  assert.equal(okSrc(fe(1, { out: { scale: 1.25 } })), flowWith("out: { turn: 45, scale: 1.5 }", "out: { turn: 45, scale: 1.25 }"));
  assert.equal(okSrc(fe(1, { out: { turn: 90, scale: 3 } })), flowWith("out: { turn: 45, scale: 1.5 }", "out: { turn: 90, scale: 3 }"));
});
test("KE05 flow READING R2: a missing field is added inside the existing flow map after its last pair (bend in scale 1.25)", () => {
  // READING: inserted as `, scale: 1.25` after the map's last pair.
  assert.equal(okSrc(fe(1, { in: { scale: 1.25 } })), flowWith("in: { turn: -45 }", "in: { turn: -45, scale: 1.25 }"));
});
test("KE05 flow: a missing out map is added after the knot's last pair with only the fields given (plain: `, out: { turn: 15 }`)", () => {
  assert.equal(okSrc(fe(2, { out: { turn: 15 } })), flowWith(PLAIN, PLAIN.replace("tension: 0.4 }", "tension: 0.4, out: { turn: 15 } }")));
});
test("KE05 flow: a missing in map with scale only (plain: `, in: { scale: 0.5 }`); start (no tension): `, out: { turn: 10 }` after width", () => {
  assert.equal(okSrc(fe(2, { in: { scale: 0.5 } })), flowWith(PLAIN, PLAIN.replace("tension: 0.4 }", "tension: 0.4, in: { scale: 0.5 } }")));
  assert.equal(okSrc(fe(0, { out: { turn: 10 } })), flowWith("- { name: start, at: [0, 0], dir: 0, width: 10 }", "- { name: start, at: [0, 0], dir: 0, width: 10, out: { turn: 10 } }"));
});
test("KE05 flow READING R5: a new map with both fields holds turn and scale (either order) and nothing else changes", () => {
  // READING: the order of the two fields inside a new map is not fixed by the contract.
  const out = okSrc(fe(2, { out: { turn: 15, scale: 2 } }));
  const a = flowWith(PLAIN, PLAIN.replace("tension: 0.4 }", "tension: 0.4, out: { turn: 15, scale: 2 } }"));
  const b = flowWith(PLAIN, PLAIN.replace("tension: 0.4 }", "tension: 0.4, out: { scale: 2, turn: 15 } }"));
  assert.ok(out === a || out === b, out);
});
test("KE05 flow: dir together with an out turn writes both (bend dir 90, out turn 30)", () => {
  assert.equal(okSrc(fe(1, { dir: 90, out: { turn: 30 } })), flowWith(BEND, BEND.replace("dir: 45,", "dir: 90,").replace("out: { turn: 45,", "out: { turn: 30,")));
});
test("KE05: written as plain decimals at 3 decimals, -0 as 0 (12.34567 -> 12.346; -0.0004 -> 0; -0 -> 0; 30.1; -12.5; scale 1.23449 -> 1.234)", () => {
  const t = (turn: number, shown: string) => assert.equal(okSrc(fe(1, { out: { turn } })), flowWith("out: { turn: 45,", `out: { turn: ${shown},`), `turn ${turn}`);
  t(12.34567, "12.346");
  t(-0.0004, "0");
  t(-0, "0");
  t(30.1, "30.1");
  t(-12.5, "-12.5");
  assert.equal(okSrc(fe(1, { out: { scale: 1.23449 } })), flowWith("scale: 1.5 }", "scale: 1.234 }"));
  // Arbiter ruling on #141: a missing turn/scale counts as its default (0/1), so a new side whose fields all round to the default writes nothing.
  assert.equal(okSrc(fe(2, { out: { turn: -0.0001 } })), FLOW, "a new side at the default turn (-0.0001 rounds to 0): nothing written");
  assert.equal(okSrc(fe(2, { out: { turn: -0.0001, scale: 1 } })), FLOW, "a new side at both defaults: nothing written");
  assert.equal(okSrc(fe(2, { out: { turn: -0.0001, scale: 2 } })), flowWith(PLAIN, PLAIN.replace("tension: 0.4 }", "tension: 0.4, out: { scale: 2 } }")), "only the non-default field is written");
});
test("KE05: a scale of 0 is allowed and written (bend out scale 0)", () => {
  assert.equal(okSrc(fe(1, { out: { scale: 0 } })), flowWith("scale: 1.5 }", "scale: 0 }"));
});
test("KE05: a negative scale is an error (existing field, new field, new map, with a good turn), and nothing is written", () => {
  for (const [k, e] of [[1, { out: { scale: -0.5 } }], [1, { in: { scale: -0.5 } }], [2, { out: { scale: -2 } }], [1, { out: { turn: 30, scale: -0.5 } }]] as [number, Edit][])
    assert.ok(errs(fe(k, e)).length >= 1, JSON.stringify(e));
});
test("KE05: non-finite turn or scale is an error (NaN, Infinity, -Infinity), on existing and new fields", () => {
  for (const [k, e] of [[1, { out: { turn: Number.NaN } }], [1, { in: { turn: Number.POSITIVE_INFINITY } }], [1, { out: { scale: Number.NaN } }],
    [2, { out: { turn: Number.NEGATIVE_INFINITY } }], [2, { in: { scale: Number.POSITIVE_INFINITY } }]] as [number, Edit][]) assert.ok(errs(fe(k, e)).length >= 1, String(e.in?.turn ?? e.in?.scale ?? e.out?.turn ?? e.out?.scale));
});
test("KE05: a bad field blocks the whole call: a good dir with a NaN turn writes nothing", () => {
  errs(fe(1, { dir: 90, out: { turn: Number.NaN } }));
});

// ---- KE05 formula lock (flow knot `locked`: in { turn: corner_turn = 20, scale: 2 * half = 1 })
test("KE05 lock: a turn that is a name is locked: an error naming the knot, side and field; nothing written", () => {
  const e = errs(fe(3, { in: { turn: 25 } })).join("\n");
  assert.ok(e.includes("locked"), `names the knot: ${e}`);
  assert.ok(/\bin\b/.test(e), `names the side: ${e}`);
  assert.ok(/\bturn\b/.test(e), `names the field: ${e}`);
});
test("KE05 lock: a scale that is a formula is locked, naming the knot, side and scale", () => {
  const e = errs(fe(3, { in: { scale: 1.5 } })).join("\n");
  assert.ok(e.includes("locked") && /\bscale\b/.test(e) && /\bin\b/.test(e), e);
});
test("KE05 lock: one locked field stops the whole call (a good out scale, a dir or a tension in the same call is not written)", () => {
  errs(fe(3, { in: { turn: 25 }, out: { scale: 0.9 } }));
  errs(fe(3, { dir: 10, in: { turn: 25 } }));
  errs(fe(3, { tension: 0.6, in: { scale: 3 } }));
});
test("KE05 lock: a locked field that already evaluates to the wanted value is left alone (turn 20; turn 20 with scale 1): ok, unchanged", () => {
  assert.equal(okSrc(fe(3, { in: { turn: 20 } })), FLOW);
  assert.equal(okSrc(fe(3, { in: { turn: 20, scale: 1 } })), FLOW);
});
test("KE05 lock: a same-value locked field does not stop the other fields: in turn 20 with out scale 0.9 writes only the out scale", () => {
  assert.equal(okSrc(fe(3, { in: { turn: 20 }, out: { scale: 0.9 } })), flowWith("out: { scale: 0.8 }", "out: { scale: 0.9 }"));
});
test("KE05: an edit of one knot leaves every other knot's line and the comments byte-identical", () => {
  const out = okSrc(fe(1, { in: { turn: -60, scale: 2 }, out: { turn: 10 } }));
  const a = FLOW.split("\n"), b = out.split("\n");
  assert.equal(a.length, b.length);
  const changed = a.map((l, i) => (l === b[i] ? -1 : i)).filter((i) => i >= 0);
  assert.deepEqual(changed, [a.findIndex((l) => l.includes("name: bend"))]);
  assert.ok(out.includes("# corner") && out.includes("# the start"));
  assert.deepEqual(knotsOf(out)[1], { name: "bend", at: [100, 0], dir: 45, width: 10, in: { turn: -60, scale: 2 }, out: { turn: 10, scale: 1.5 } });
});

// ---- KE05 block
test("KE05 block: a field of a nested block map is replaced in place (bend in turn -45 -> -60)", () => {
  assert.equal(okSrc(be(1, { in: { turn: -60 } })), blockWith("              turn: -45\n", "              turn: -60\n"));
});
test("KE05 block: both fields of a nested block map are replaced in place (deep out turn 30 -> 60, scale 1.2 -> 0.75)", () => {
  assert.equal(okSrc(be(3, { out: { turn: 60, scale: 0.75 } })), blockWith("              turn: 30\n              scale: 1.2\n", "              turn: 60\n              scale: 0.75\n"));
});
test("KE05 block READING R2: a missing field inside a nested block map is a new line after its last pair at its indent (bend in scale 0.5)", () => {
  // READING: as tension is added to a block knot today, at the nested map's key indent (14 spaces).
  assert.equal(okSrc(be(1, { in: { scale: 0.5 } })), blockWith("              turn: -45\n", "              turn: -45\n              scale: 0.5\n"));
});
test("KE05 block: a missing field inside a flow map of a block knot (bend out scale 2 -> `out: { turn: 45, scale: 2 }`)", () => {
  assert.equal(okSrc(be(1, { out: { scale: 2 } })), blockWith("            out: { turn: 45 }\n", "            out: { turn: 45, scale: 2 }\n"));
});
/** The text has exactly one more line than BLOCK, inserted right after the line `afterLine`; returns that new line. */
function insertedLine(out: string, afterLine: string): string {
  const a = BLOCK.split("\n"), b = out.split("\n");
  const i = a.indexOf(afterLine);
  assert.ok(i >= 0, `stale fixture: ${afterLine}`);
  assert.equal(b.length, a.length + 1, "exactly one new line");
  assert.deepEqual(b.slice(0, i + 1), a.slice(0, i + 1), "every line before is unchanged");
  assert.deepEqual(b.slice(i + 2), a.slice(i + 1), "every line after is unchanged");
  return b[i + 1]!;
}
const atKnotIndent = (line: string, key: string) => line.startsWith(`            ${key}:`) && !line.startsWith("             ");
test("KE05 block READING R3: a missing out map is one new line at the knot's indent after its last pair (plain: out turn 15)", () => {
  // READING: one line `<knot indent>out: ...`; its value parses to { turn: 15 }.
  const out = okSrc(be(2, { out: { turn: 15 } }));
  const line = insertedLine(out, "            tension: 0.4");
  assert.ok(atKnotIndent(line, "out"), `at the knot's indent (12): "${line}"`);
  assert.deepEqual(knotsOf(out)[2], { name: "plain", at: [200, 0], dir: 0, width: 10, tension: 0.4, out: { turn: 15 } });
});
test("KE05 block READING R3: a missing in map with scale only (plain: in scale 0.5)", () => {
  const out = okSrc(be(2, { in: { scale: 0.5 } }));
  const line = insertedLine(out, "            tension: 0.4");
  assert.ok(atKnotIndent(line, "in"), `at the knot's indent: "${line}"`);
  assert.deepEqual(knotsOf(out)[2]!.in, { scale: 0.5 });
});
test("KE05 block READING R6: when the last pair is a nested block map, the new in map goes after that map's last line (deep in turn -30)", () => {
  const out = okSrc(be(3, { in: { turn: -30 } }));
  const line = insertedLine(out, "              scale: 1.2");
  assert.ok(atKnotIndent(line, "in"), `at the knot's indent: "${line}"`);
  assert.deepEqual(knotsOf(out)[3], { name: "deep", at: [300, 0], dir: 0, width: 10, out: { turn: 30, scale: 1.2 }, in: { turn: -30 } });
});

test("KE05 READING R4: a side with no fields (`in: {}`) writes nothing (an empty map would be a load error)", () => {
  // READING: an empty side edit is no change.
  assert.equal(okSrc(fe(2, { in: {} })), FLOW);
  assert.equal(okSrc(be(2, { out: {} })), BLOCK);
});

// ---- KE06 Make smooth
test("KE06 flow: smooth deletes in and out whole with their separating `, ` (bend); the rest of the line and file are byte-identical", () => {
  assert.equal(okSrc(fe(1, { smooth: true })), flowWith(BEND, "- { name: bend, at: [100, 0], dir: 45, width: 10 } # corner"));
});
test("KE06 flow: expressions are deleted too (locked: in { turn: corner_turn, scale: 2 * half }, out { scale: 0.8 })", () => {
  assert.equal(okSrc(fe(3, { smooth: true })), flowWith(LOCKED, "- { name: locked, at: [300, 0], dir: 0, width: 10 }"));
});
test("KE06 flow: an in between other pairs, and an out as the first pair, are deleted with one separator", () => {
  assert.equal(okSrc(fe(4, { smooth: true })), flowWith("- { name: mid, at: [350, 0], in: { turn: 5 }, dir: 0, width: 10 }", "- { name: mid, at: [350, 0], dir: 0, width: 10 }"));
  assert.equal(okSrc(fe(5, { smooth: true })), flowWith("- { out: { turn: 5 }, name: lead, at: [375, 0], dir: 0, width: 10 }", "- { name: lead, at: [375, 0], dir: 0, width: 10 }"));
});
test("KE06 block: smooth deletes the in and out lines (a nested block map and a flow map) of bend", () => {
  assert.equal(okSrc(be(1, { smooth: true })), blockWith("            in:\n              turn: -45\n            out: { turn: 45 }\n", ""));
});
test("KE06 block: smooth deletes a nested block out map, all its lines (deep)", () => {
  assert.equal(okSrc(be(3, { smooth: true })), blockWith("            out:\n              turn: 30\n              scale: 1.2\n", ""));
});
test("KE06: a knot with neither in nor out: ok and the source unchanged (flow plain, start; block plain)", () => {
  assert.equal(okSrc(fe(2, { smooth: true })), FLOW);
  assert.equal(okSrc(fe(0, { smooth: true })), FLOW);
  assert.equal(okSrc(be(2, { smooth: true })), BLOCK);
});
test("KE06: smooth together with in, out, dir or tension is an error, nothing written (even when the other value is the same)", () => {
  for (const e of [{ smooth: true, in: { turn: 1 } }, { smooth: true, out: { scale: 1 } }, { smooth: true, dir: 10 }, { smooth: true, tension: 0.5 }, { smooth: true, dir: 45 }] as Edit[]) {
    assert.ok(errs(fe(1, e)).length >= 1, JSON.stringify(e));
    assert.ok(errs(be(2, e)).length >= 1, "block " + JSON.stringify(e));
  }
});

// ---- KE07 same-value edits
test("KE07: same-value edits write nothing: bend in -45, out 45 / 1.5, dir 45 with in -45 (flow); bend in -45 out 45, deep out 30 / 1.2 (block)", () => {
  assert.equal(okSrc(fe(1, { in: { turn: -45 } })), FLOW);
  assert.equal(okSrc(fe(1, { out: { turn: 45, scale: 1.5 } })), FLOW);
  assert.equal(okSrc(fe(1, { dir: 45, in: { turn: -45 }, out: { scale: 1.5 } })), FLOW);
  assert.equal(okSrc(be(1, { in: { turn: -45 }, out: { turn: 45 } })), BLOCK);
  assert.equal(okSrc(be(3, { out: { turn: 30, scale: 1.2 } })), BLOCK);
});
test("KE07: a value equal after rounding to 3 decimals writes nothing (out turn 45.0004, out scale 1.5004)", () => {
  assert.equal(okSrc(fe(1, { out: { turn: 45.0004 } })), FLOW);
  assert.equal(okSrc(fe(1, { out: { scale: 1.5004 } })), FLOW);
});
test("KE05: deterministic (the same call twice gives the same bytes)", () => {
  assert.equal(okSrc(fe(2, { out: { turn: 15, scale: 2 } })), okSrc(fe(2, { out: { turn: 15, scale: 2 } })));
});
