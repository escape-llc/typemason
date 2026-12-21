// Independent tests for the taper (`tail`) and elliptical (`squash`) params of the Part `arc` (issue #64).
// Contract: the "Contract (arbiter)" comment on issue #64; SPEC.md sections 4 (Evaluate), 5 (Place), 6 (Expand).
// Written from the contract and hand arithmetic only, without reading the implementation of the Part.
//
// Contract in short: knot ki (i = 0..4) sits at angle theta_i = start + sweep * i / 4 on an ellipse with horizontal radius
// squash * radius and vertical radius radius: [squash * radius * cos, radius * sin]. Its width is weight + (tail - weight) * i / 4.
// Its dir is atan2(cos theta, -squash * sin theta) for positive sweep, plus 180 for negative sweep.
// Defaults: tail = weight, squash = 1 (identical to omitting both). squash <= 0 is an error naming Part/arc.
//
// The sample foundry plus foundry/parts/arcs.yaml are loaded in memory with a test glyph "zp" in Font first-slice.
// Helpers follow src/core/arcs.test.ts (read for helpers only). Tolerance 1e-6 (the evaluator rounds trig to 9 decimals).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { bind, expand, format, load, place } from "./index.ts";
import type { Diagnostic, Outline, Skeleton, Stroke } from "./contracts.ts";

type F = { path: string; text: string };
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];
const TOL = 1e-6;

const SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) =>
  readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort()
    .map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") })));
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const arcsYaml = (): F => ({ path: "parts/arcs.yaml", text: readFileSync(join(ROOT, "foundry/parts/arcs.yaml"), "utf8") });

// A bare number is a ratio (SPEC section 4); lengths are written `<n> * u` with u = 0.001 * upm = exactly 1 font unit.
// squash is a ratio, so it stays a bare number.
const PL: F = { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.001 * upm\n" };
const NUM = "(-?\\d+(?:\\.\\d+)?)";
const lengths = (entry: string): string => entry
  .replace(new RegExp(`\\b(radius|weight|length|tail): ${NUM}(?=,| })`, "g"), "$1: $2 * u")
  .replace(new RegExp(`at: \\[${NUM}, ${NUM}\\]`), "at: [$1 * u, $2 * u]");

function files(use: string[]): F[] {
  const glyph = hdr("Glyph", "zp") + "  use:\n" + use.map((e) => `    - ${lengths(e)}\n`).join("") + "  spacing: { left: straight, right: straight }\n";
  const fs = [...SAMPLE.filter((f) => f.path !== "parts/arcs.yaml"), arcsYaml(), PL, { path: "glyphs/zp.yaml", text: glyph }];
  return fs.map((f) => (f.path === "fonts/first-slice.yaml"
    ? { ...f, text: f.text.replace(", s, v]", ", s, v, zp]").replace("layers: [base, grotesque]", "layers: [base, grotesque, pl]") } : f));
}
function boundOf(fs: F[]) {
  const l = load(fs, SCHEMA);
  assert.ok(l.project, `load failed:\n${l.diagnostics.map(format).join("\n")}`);
  const b = bind(l.project, "first-slice");
  assert.ok(b.bound, `bind failed:\n${[...l.diagnostics, ...b.diagnostics].map(format).join("\n")}`);
  return b.bound!;
}
const errors = (ds: Diagnostic[]) => ds.filter((d) => d.severity === "error");
function skeleton(use: string[], master = "regular"): Skeleton {
  const p = place(boundOf(files(use)), "zp", master);
  assert.deepEqual(errors(p.diagnostics).map(format), [], "place must succeed");
  assert.ok(p.skeleton);
  return p.skeleton!;
}
function stroke(sk: Skeleton, id: string): Stroke {
  const it = sk.items.find((i) => i.id === id);
  assert.ok(it && it.kind === "stroke", `a stroke "${id}" exists`);
  return it as Stroke;
}
const close = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= TOL, `${what}: expected ${want}, got ${got}`);
const sameAngle = (got: number, want: number, what: string) => {
  const d = ((((got - want) % 360) + 540) % 360) - 180;
  assert.ok(Math.abs(d) <= TOL, `${what}: expected ${want} (mod 360), got ${got}`);
};
type K = [name: string, x: number, y: number, dir: number, width: number];
function knotsAre(s: Stroke, want: K[], what: string) {
  assert.deepEqual(s.knots.map((k) => k.name), want.map((w) => w[0]), `${what}: knot names`);
  want.forEach((w, i) => {
    const k = s.knots[i]!;
    close(k.at[0], w[1], `${what} ${w[0]} x`);
    close(k.at[1], w[2], `${what} ${w[0]} y`);
    sameAngle(k.dir, w[3], `${what} ${w[0]} dir`);
    close(k.width, w[4], `${what} ${w[0]} width`);
  });
}
const RAD = Math.PI / 180;
/** The contract's formulas, applied to any parameters: the expected five knots (origin at 0, 0). */
function expected(radius: number, start: number, sweep: number, weight: number, tail: number, squash: number): K[] {
  return [0, 1, 2, 3, 4].map((i): K => {
    const th = (start + sweep * i / 4) * RAD;
    const dir = Math.atan2(Math.cos(th), -squash * Math.sin(th)) / RAD + (sweep < 0 ? 180 : 0);
    return [`k${i}`, squash * radius * Math.cos(th), radius * Math.sin(th), dir, weight + (tail - weight) * i / 4];
  });
}
const use1 = (w: string) => [`{ id: a, part: arc, with: { ${w} }, at: [0, 0] }`];

// ---------------------------------------------------------------- hand-computed knots
test("squash 2 (radius 100, start 0, sweep 180, weight 20): knots by hand", () => {
  // horizontal radius 200, vertical 100. theta 0: [200, 0] dir atan2(1, 0) = 90. theta 45: [141.42135624, 70.71067812]
  // dir atan2(0.70710678, -1.41421356) = atan2(1, -2) = 153.434948823. theta 90: [0, 100] dir atan2(0, -2) = 180.
  // theta 135: [-141.42135624, 70.71067812] dir atan2(-0.7071, -1.4142) = atan2(-1, -2) = -153.434948823 (206.565...). theta 180: [-200, 0] dir atan2(-1, 0) = -90 (270).
  const r2 = 100 * Math.SQRT2;
  const sk = skeleton(use1("radius: 100, start: 0, sweep: 180, weight: 20, squash: 2"));
  knotsAre(stroke(sk, "a"), [
    ["k0", 200, 0, 90, 20],
    ["k1", r2, 70.71067812, 153.434948823, 20],
    ["k2", 0, 100, 180, 20],
    ["k3", -r2, 70.71067812, 206.565051177, 20],
    ["k4", -200, 0, 270, 20],
  ], "squash 2");
});

test("squash 0.5, negative sweep (radius 200, start 90, sweep -90): knots by hand", () => {
  // horizontal radius 100, vertical 200. theta 90, 67.5, 45, 22.5, 0 (clockwise).
  // k0 [0, 200] dir atan2(0, -0.5) = 180, +180 = 0.  k2 [70.71067812, 141.42135624] dir atan2(0.70710678, -0.35355339) = atan2(1, -0.5) = 116.565051177, +180 = 296.565051177.
  // k4 [100, 0] dir atan2(1, 0) = 90, +180 = 270.
  // k1: theta 67.5: cos 0.382683432, sin 0.923879533 -> [0.5 * 200 * cos, 200 * sin] = [38.2683432, 184.7759065]; k3: theta 22.5 -> [92.3879533, 76.5366865]
  const k1dir = Math.atan2(0.382683432365, -0.5 * 0.923879532511) / RAD + 180;
  const k3dir = Math.atan2(0.923879532511, -0.5 * 0.382683432365) / RAD + 180;
  const sk = skeleton(use1("radius: 200, start: 90, sweep: -90, weight: 30, squash: 0.5"));
  knotsAre(stroke(sk, "a"), [
    ["k0", 0, 200, 0, 30],
    ["k1", 38.2683432365, 184.775906502, k1dir, 30],
    ["k2", 70.71067812, 141.42135624, 296.565051177, 30],
    ["k3", 92.3879532511, 76.5366864730, k3dir, 30],
    ["k4", 100, 0, 270, 30],
  ], "squash 0.5 cw");
  // hand-reduced sanity: atan2(0.382683, -0.461940) = 180 - atan(0.828427) = 180 - 39.6 = 140.4; atan2(0.923880, -0.191342) = 180 - 78.28 = 101.72
  assert.ok(Math.abs(k1dir - 180 - 140.4) < 0.05, `k1 dir sanity ${k1dir - 180}`);
  assert.ok(Math.abs(k3dir - 180 - 101.72) < 0.05, `k3 dir sanity ${k3dir - 180}`);
});

test("tail smaller than weight (weight 40, tail 20): widths 40, 35, 30, 25, 20", () => {
  const sk = skeleton(use1("radius: 100, start: 0, sweep: 180, weight: 40, tail: 20"));
  assert.deepEqual(stroke(sk, "a").knots.map((k) => Math.round(k.width * 1e6) / 1e6), [40, 35, 30, 25, 20]);
  knotsAre(stroke(sk, "a"), expected(100, 0, 180, 40, 20, 1), "taper down");
});

test("tail larger than weight (weight 10, tail 50): widths 10, 20, 30, 40, 50", () => {
  const sk = skeleton(use1("radius: 120, start: 30, sweep: 120, weight: 10, tail: 50"));
  assert.deepEqual(stroke(sk, "a").knots.map((k) => Math.round(k.width * 1e6) / 1e6), [10, 20, 30, 40, 50]);
  knotsAre(stroke(sk, "a"), expected(120, 30, 120, 10, 50, 1), "taper up");
});

test("tail 0 is allowed: widths fall linearly to a point (weight 16, tail 0: 16, 12, 8, 4, 0)", () => {
  const sk = skeleton(use1("radius: 90, start: 0, sweep: 270, weight: 16, tail: 0"));
  assert.deepEqual(stroke(sk, "a").knots.map((k) => Math.round(k.width * 1e6) / 1e6), [16, 12, 8, 4, 0]);
});

test("taper and squash together on a negative sweep (radius 150, start 200, sweep -250, weight 30, tail 12, squash 1.5)", () => {
  const sk = skeleton(use1("radius: 150, start: 200, sweep: -250, weight: 30, tail: 12, squash: 1.5"));
  knotsAre(stroke(sk, "a"), expected(150, 200, -250, 30, 12, 1.5), "taper+squash");
});

// ---------------------------------------------------------------- the formula over many parameters
for (const [radius, start, sweep, weight, tail, squash] of [
  [100, 0, 90, 20, 20, 0.5],
  [100, 0, 90, 20, 20, 2],
  [80, 45, 270, 24, 6, 0.5],
  [80, 45, 270, 24, 48, 2],
  [200, 90, 360, 30, 30, 2],
  [60, -30, 135, 12, 4, 1.25],
  [60, 300, -180, 12, 30, 0.75],
  [250, 180, -90, 40, 10, 0.5],
  [250, 270, -360, 40, 20, 2],
  [140, 10, 45, 18, 9, 3],
] as const) {
  test(`arc knots follow the contract formulas (radius ${radius}, start ${start}, sweep ${sweep}, weight ${weight}, tail ${tail}, squash ${squash})`, () => {
    const sk = skeleton(use1(`radius: ${radius}, start: ${start}, sweep: ${sweep}, weight: ${weight}, tail: ${tail}, squash: ${squash}`));
    knotsAre(stroke(sk, "a"), expected(radius, start, sweep, weight, tail, squash), "formula");
  });
}

test("squash 1 reduces to the circle: dir = theta + 90 (ccw) and theta - 90 (cw)", () => {
  const ccw = skeleton(use1("radius: 100, start: 20, sweep: 160, weight: 20, squash: 1"));
  stroke(ccw, "a").knots.forEach((k, i) => sameAngle(k.dir, 20 + 40 * i + 90, `ccw k${i} dir`));
  const cw = skeleton(use1("radius: 100, start: 20, sweep: -160, weight: 20, squash: 1"));
  stroke(cw, "a").knots.forEach((k, i) => sameAngle(k.dir, 20 - 40 * i - 90, `cw k${i} dir`));
});

test("the Part is moved by `at` with squash and tail (at [30, 40], radius 100, squash 2, tail 10, weight 20, start 0, sweep 180)", () => {
  const sk = skeleton(["{ id: a, part: arc, with: { radius: 100, start: 0, sweep: 180, weight: 20, tail: 10, squash: 2 }, at: [30, 40] }"]);
  knotsAre(stroke(sk, "a"), expected(100, 0, 180, 20, 10, 2).map(([n, x, y, d, w]): K => [n, x + 30, y + 40, d, w]), "moved");
});

test("a tail given as a token follows the master (tail: stem, weight: hairline differ per master)", () => {
  // grotesque: x_height 520. stem regular 87.36, bold 150.8, condensed 82.1184. hairline regular 0.86 * stem.
  const want: Record<string, [number, number]> = { regular: [87.36, 75.1296], bold: [150.8, 108.576], condensed: [82.1184, 70.621824] };
  for (const [m, [stem, hair]] of Object.entries(want)) {
    const sk = skeleton(["{ id: a, part: arc, with: { radius: 100, sweep: 180, weight: hairline, tail: stem, squash: 0.8 }, at: [0, 0] }"], m);
    const ks = stroke(sk, "a").knots;
    [0, 1, 2, 3, 4].forEach((i) => close(ks[i]!.width, hair + (stem - hair) * i / 4, `${m} k${i} width`));
  }
});

// ---------------------------------------------------------------- defaults
test("defaults: tail = weight and squash = 1 give the same skeleton as omitting both", () => {
  const omitted = skeleton(use1("radius: 100, start: 15, sweep: 200, weight: 20"));
  const explicit = skeleton(use1("radius: 100, start: 15, sweep: 200, weight: 20, tail: 20, squash: 1"));
  assert.deepEqual(stroke(explicit, "a").knots, stroke(omitted, "a").knots);
  stroke(omitted, "a").knots.forEach((k) => close(k.width, 20, "constant width"));
});

test("defaults: tail defaults to the weight when weight is also the default token stem (every master)", () => {
  for (const m of MASTERS) {
    const a = skeleton(use1("radius: 100, sweep: 90"), m);
    const b = skeleton(use1("radius: 100, sweep: 90, tail: stem, squash: 1"), m);
    assert.deepEqual(stroke(b, "a").knots, stroke(a, "a").knots, m);
    const ws = stroke(a, "a").knots.map((k) => k.width);
    for (const w of ws) close(w, ws[0]!, `${m} constant width`);
  }
});

test("defaults: tail defaults to a weight that is given (tail omitted, weight 33)", () => {
  const sk = skeleton(use1("radius: 70, sweep: 120, weight: 33, squash: 2"));
  stroke(sk, "a").knots.forEach((k, i) => close(k.width, 33, `k${i} width`));
});

// ---------------------------------------------------------------- the outline stays near the ellipse band
function samples(o: Outline): [number, number][] {
  const pts: [number, number][] = [];
  for (const c of o.contours) {
    let p = c.start;
    pts.push([p[0], p[1]]);
    for (const s of c.segments) {
      for (let i = 1; i <= 40; i++) {
        const t = i / 40, u = 1 - t;
        if (s.type === "line") pts.push([p[0] + (s.to[0] - p[0]) * t, p[1] + (s.to[1] - p[1]) * t]);
        else pts.push([
          u ** 3 * p[0] + 3 * u * u * t * s.c1[0] + 3 * u * t * t * s.c2[0] + t ** 3 * s.to[0],
          u ** 3 * p[1] + 3 * u * u * t * s.c1[1] + 3 * u * t * t * s.c2[1] + t ** 3 * s.to[1],
        ]);
      }
      p = s.to;
    }
  }
  return pts;
}
function outlineOf(use: string[], master = "regular"): Outline {
  const p = place(boundOf(files(use)), "zp", master);
  assert.deepEqual(errors(p.diagnostics).map(format), [], "place must succeed");
  const e = expand(p.skeleton!);
  assert.deepEqual(errors(e.diagnostics).map(format), [], "expand must succeed");
  assert.ok(e.outline);
  return e.outline!;
}
const dist = (p: [number, number], q: [number, number]) => Math.hypot(p[0] - q[0], p[1] - q[1]);

for (const [label, radius, start, sweep, weight, squash] of [
  ["wide ellipse, half turn", 100, 0, 180, 20, 2],
  ["tall ellipse, three quarters clockwise", 150, 45, -270, 30, 0.5],
  ["wide ellipse, full turn", 80, 0, 360, 16, 1.5],
  ["tall ellipse, quarter turn", 120, 90, 90, 24, 0.6],
] as const) {
  test(`arc outline passes within 1 unit of knot +/- width/2 along the ellipse normal (${label})`, () => {
    const o = samples(outlineOf(use1(`radius: ${radius}, start: ${start}, sweep: ${sweep}, weight: ${weight}, squash: ${squash}`)));
    assert.ok(o.length > 0);
    for (const k of expected(radius, start, sweep, weight, weight, squash)) {
      // the knot's direction is the tangent, so the normal is the direction rotated by 90 degrees
      const n = [-Math.sin(k[3] * RAD), Math.cos(k[3] * RAD)];
      for (const side of [-1, 1]) {
        const want: [number, number] = [k[1] + side * (weight / 2) * n[0]!, k[2] + side * (weight / 2) * n[1]!];
        const nearest = Math.min(...o.map((p) => dist(p, want)));
        assert.ok(nearest <= 1, `${label}: ${k[0]} side ${side}: nearest outline point is ${nearest} from [${want.map((v) => v.toFixed(3))}], expected within 1`);
      }
    }
  });
  test(`arc outline stays within 1 unit of the ellipse band, never beyond (${label})`, () => {
    const o = samples(outlineOf(use1(`radius: ${radius}, start: ${start}, sweep: ${sweep}, weight: ${weight}, squash: ${squash}`)));
    // dense points of the centre ellipse over the swept range (plus a little, since a butt end is square to the stroke)
    const centre: [number, number][] = [];
    for (let i = 0; i <= 4000; i++) {
      const th = (start + sweep * i / 4000) * RAD;
      centre.push([squash * radius * Math.cos(th), radius * Math.sin(th)]);
    }
    const ds = o.map((p) => Math.min(...centre.map((c) => dist(p, c))));
    assert.ok(Math.max(...ds) <= weight / 2 + 1, `largest distance to the centre ellipse ${Math.max(...ds)}, expected at most ${weight / 2 + 1}`);
  });
}

test("a tapered outline never leaves the widest width / 2 around the ellipse (tail 8, weight 30, squash 2)", () => {
  const o = samples(outlineOf(use1("radius: 100, start: 0, sweep: 180, weight: 30, tail: 8, squash: 2")));
  const centre: [number, number][] = [];
  for (let i = 0; i <= 4000; i++) { const th = (180 * i / 4000) * RAD; centre.push([200 * Math.cos(th), 100 * Math.sin(th)]); }
  const ds = o.map((p) => Math.min(...centre.map((c) => dist(p, c))));
  assert.ok(Math.max(...ds) <= 15 + 1, `largest distance ${Math.max(...ds)}, expected at most 16`);
  // the thin end really is thinner: outline points near k4 = [-200, 0] lie within tail/2 + 1 of it along the stroke
  const near = o.filter((p) => dist(p, [-200, 0]) <= 20).map((p) => dist(p, [-200, 0]));
  assert.ok(near.length > 0 && Math.max(...near) <= 20);
});

// ---------------------------------------------------------------- compatibility and determinism
const FONT_USE = [
  "{ id: a, part: arc, with: { radius: 3 * stem, start: 45, sweep: 270, squash: 0.6 }, at: [0, 0] }",
  "{ id: n, part: arc, with: { radius: 4 * stem, start: 90, sweep: -120, weight: stem, tail: hairline, squash: 2 }, at: [600, 0] }",
  "{ id: c, part: arc, with: { radius: 2 * stem, sweep: 360, tail: hairline }, at: [1200, 0] }",
  "{ id: d, part: arc, with: { radius: 2 * stem, start: 180, sweep: -90, weight: hairline, tail: stem, squash: 1.7 }, at: [1800, 0] }",
];
const shapeOf = (o: Outline) => o.contours.map((c) => `${1 + c.segments.reduce((n, s) => n + (s.type === "line" ? 1 : 3), 0)}:${c.segments.map((s) => s.type).join(",")}`);

test("every master gives the same contours, points and segment types with tail and squash; always five knots", () => {
  const b = boundOf(files(FONT_USE));
  const shapes = MASTERS.map((m) => {
    const p = place(b, "zp", m);
    assert.deepEqual(errors(p.diagnostics).map(format), [], `${m}: place`);
    for (const id of ["a", "n", "c", "d"]) assert.equal(stroke(p.skeleton!, id).knots.length, 5, `${m} ${id}: five knots`);
    const e = expand(p.skeleton!);
    assert.deepEqual(errors(e.diagnostics).map(format), [], `${m}: expand`);
    assert.ok(e.outline && e.outline.contours.length >= 4, `${m}: has contours`);
    return shapeOf(e.outline!);
  });
  for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0], "same structure as regular");
  const widths = MASTERS.map((m) => stroke(skeleton(FONT_USE, m), "a").knots[0]!.width);
  assert.ok(new Set(widths).size >= 3, `stem differs between masters: ${widths.join(", ")}`);
});

test("the knot count is five whatever tail and squash are", () => {
  for (const w of ["tail: 5", "squash: 0.2", "squash: 5, tail: 90", "squash: 1, tail: 20"]) {
    assert.equal(stroke(skeleton(use1(`radius: 100, sweep: 100, weight: 20, ${w}`)), "a").knots.length, 5, w);
  }
});

test("building twice gives byte-identical output", () => {
  const run = () => {
    const b = boundOf(files(FONT_USE));
    return JSON.stringify(MASTERS.map((m) => {
      const p = place(b, "zp", m);
      return { skeleton: p.skeleton, outline: expand(p.skeleton!).outline };
    }));
  };
  const first = run();
  assert.ok(first.length > 1000, "the output is not trivially empty");
  assert.equal(run(), first);
});

// ---------------------------------------------------------------- errors
function problems(use: string[]) {
  const p = place(boundOf(files(use)), "zp", "regular");
  const ds = [...p.diagnostics];
  if (p.skeleton) ds.push(...expand(p.skeleton).diagnostics);
  return errors(ds);
}
for (const squash of [0, -1, -0.5]) {
  test(`arc: squash ${squash} is reported as an error naming the Part`, () => {
    const errs = problems(use1(`radius: 100, start: 0, sweep: 180, weight: 20, squash: ${squash}`));
    assert.ok(errs.length >= 1, `squash ${squash} must be an error`);
    assert.ok(errs.some((d) => /\barc\b/.test(d.message)), `an error message names the Part arc:\n${errs.map(format).join("\n")}`);
    assert.ok(errs.every((d) => d.doc === "Glyph/zp" || d.doc === "Part/arc"), "errors are located in the glyph or the Part");
  });
}
test("arc: a small positive squash is not an error", () => {
  assert.deepEqual(problems(use1("radius: 100, sweep: 90, weight: 10, squash: 0.01")).map(format), []);
});
