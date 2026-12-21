// Independent tests for the Parts `arc` and `hook` (issue #45, foundry/parts/arcs.yaml).
// Contract: the "Contract for the two new Parts" comment on issue #45; SPEC.md sections 4 (Evaluate), 5 (Place), 6 (Expand), 9.
// Written from the contract and hand arithmetic only, without reading any implementation of the Parts.
//
// Method. The sample foundry plus foundry/parts/arcs.yaml (read from that path; these tests fail until it exists) are loaded in memory,
// a test glyph "zp" is added to Font first-slice, and each test lists the `use` entries of that glyph. Its four masters
// (regular, bold, condensed, bold-condensed) give different `stem` values from the sample flavors.
// Ports are read back with a small test Part `probe` whose first knot takes x, y, dir and width from a port.
// Tolerance is 1e-6 (the evaluator rounds trig to 9 decimals).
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
// Reads the Parts from their path; throws (so every test fails) while the file does not exist.
const arcsYaml = (): F => ({ path: "parts/arcs.yaml", text: readFileSync(join(ROOT, "foundry/parts/arcs.yaml"), "utf8") });
const PROBE: F = {
  path: "parts/probe.yaml",
  text: hdr("Part", "probe") +
    "  params:\n    px: { type: length, default: 0 }\n    py: { type: length, default: 0 }\n    pd: { type: ratio, default: 0 }\n    pw: { type: length, default: 0 }\n" +
    "  curve:\n    tension: 0.5\n    knots:\n      - { name: v, at: [px, py], dir: pd, width: pw }\n      - { name: o, at: [px + 10 * u, py], dir: 0, width: 0 }\n",
};

// SPEC section 4: a bare number is a ratio, so a length must be written as a length expression. The test flavor `pl` gives
// the token `u = 0.001 * upm` = exactly 1 font unit (upm is 1000), and `lengths` writes every literal length of a `use` entry
// (the params radius, weight, length, tail and the numbers of `at`) as `<n> * u`. The numbers, and so every expectation, stay in font units.
const PL: F = { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.001 * upm\n" };
const NUM = "(-?\\d+(?:\\.\\d+)?)";
const lengths = (entry: string): string => entry
  .replace(new RegExp(`\\b(radius|weight|length|tail): ${NUM}(?=,| })`, "g"), "$1: $2 * u")
  .replace(new RegExp(`at: \\[${NUM}, ${NUM}\\]`), "at: [$1 * u, $2 * u]");

/** Files for a Font whose glyph "zp" has the given `use` entries (one flow mapping each). */
function files(use: string[]): F[] {
  const glyph = hdr("Glyph", "zp") + "  use:\n" + use.map((e) => `    - ${lengths(e)}\n`).join("") + "  spacing: { left: straight, right: straight }\n";
  const fs = [...SAMPLE.filter((f) => f.path !== "parts/arcs.yaml"), arcsYaml(), PROBE, PL, { path: "glyphs/zp.yaml", text: glyph }];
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

// ---------------------------------------------------------------- arc: knots
const s2 = Math.SQRT1_2; // cos 45 = sin 45

test("arc: radius 100, start 0, sweep 180, weight 20 gives five knots at 0, 45, 90, 135, 180 degrees, dir = angle + 90", () => {
  // theta = 0, 45, 90, 135, 180; position (100 cos, 100 sin); dir theta + 90
  const sk = skeleton(["{ id: a, part: arc, with: { radius: 100, start: 0, sweep: 180, weight: 20 }, at: [0, 0] }"]);
  knotsAre(stroke(sk, "a"), [
    ["k0", 100, 0, 90, 20],
    ["k1", 100 * s2, 100 * s2, 135, 20],
    ["k2", 0, 100, 180, 20],
    ["k3", -100 * s2, 100 * s2, 225, 20],
    ["k4", -100, 0, 270, 20],
  ], "arc ccw");
});

test("arc: negative sweep goes clockwise and dir = angle - 90 (radius 200, start 90, sweep -90)", () => {
  // theta = 90, 67.5, 45, 22.5, 0; dir theta - 90 = 0, -22.5, -45, -67.5, -90
  const sk = skeleton(["{ id: a, part: arc, with: { radius: 200, start: 90, sweep: -90, weight: 30 }, at: [0, 0] }"]);
  knotsAre(stroke(sk, "a"), [
    ["k0", 0, 200, 0, 30],
    ["k1", 200 * Math.cos(67.5 * Math.PI / 180), 200 * Math.sin(67.5 * Math.PI / 180), -22.5, 30],
    ["k2", 200 * s2, 200 * s2, -45, 30],
    ["k3", 200 * Math.cos(22.5 * Math.PI / 180), 200 * Math.sin(22.5 * Math.PI / 180), -67.5, 30],
    ["k4", 200, 0, -90, 30],
  ], "arc cw");
  // sanity of the numbers above: cos 67.5 = 0.382683432, sin 67.5 = 0.923879533
  close(stroke(sk, "a").knots[1]!.at[0], 76.5366865, "k1 x by hand");
  close(stroke(sk, "a").knots[1]!.at[1], 184.7759065, "k1 y by hand");
});

test("arc: sweep 360 is a full circle in five knots, the last at the same place as the first", () => {
  // theta = 0, 90, 180, 270, 360 at radius 50; dir 90, 180, 270, 360 (= 0), 450 (= 90)
  const sk = skeleton(["{ id: a, part: arc, with: { radius: 50, start: 0, sweep: 360, weight: 10 }, at: [0, 0] }"]);
  knotsAre(stroke(sk, "a"), [
    ["k0", 50, 0, 90, 10],
    ["k1", 0, 50, 180, 10],
    ["k2", -50, 0, 270, 10],
    ["k3", 0, -50, 0, 10],
    ["k4", 50, 0, 90, 10],
  ], "arc 360");
});

test("arc: start 30, sweep 120, radius 80 (theta 30, 60, 90, 120, 150)", () => {
  const h = Math.sqrt(3) / 2;
  const sk = skeleton(["{ id: a, part: arc, with: { radius: 80, start: 30, sweep: 120, weight: 12 }, at: [0, 0] }"]);
  knotsAre(stroke(sk, "a"), [
    ["k0", 80 * h, 40, 120, 12],
    ["k1", 40, 80 * h, 150, 12],
    ["k2", 0, 80, 180, 12],
    ["k3", -40, 80 * h, 210, 12],
    ["k4", -80 * h, 40, 240, 12],
  ], "arc 30/120");
});

test("arc: the Part is moved by `at`, and flip horizontal mirrors x and gives dir 180 - dir", () => {
  // radius 100, start 0, sweep 180 flipped horizontally: x -> -x, dir -> 180 - dir (reduced to [0, 360)), then moved by (30, 40)
  const sk = skeleton(["{ id: a, part: arc, flip: horizontal, with: { radius: 100, start: 0, sweep: 180, weight: 20 }, at: [30, 40] }"]);
  knotsAre(stroke(sk, "a"), [
    ["k0", 30 - 100, 40, 90, 20],
    ["k1", 30 - 100 * s2, 40 + 100 * s2, 45, 20],
    ["k2", 30, 140, 0, 20],
    ["k3", 30 + 100 * s2, 40 + 100 * s2, 315, 20],
    ["k4", 130, 40, 270, 20],
  ], "arc flipped");
});

test("arc: the default weight is the token stem, which differs per master", () => {
  // the font layers grotesque, so x_height = 0.52 * 1000 = 520. stem: regular 0.168 * 520 = 87.36; bold 0.29 * 520 = 150.8; condensed 87.36 * 0.94 = 82.1184
  const want: Record<string, number> = { regular: 87.36, bold: 150.8, condensed: 82.1184 };
  for (const [m, w] of Object.entries(want)) {
    const sk = skeleton(["{ id: a, part: arc, with: { radius: 100, sweep: 90 }, at: [0, 0] }"], m);
    for (const k of stroke(sk, "a").knots) close(k.width, w, `${m} width`);
    close(stroke(sk, "a").knots[0]!.at[0], 100, `${m} default start is 0: k0 x`);
    close(stroke(sk, "a").knots[0]!.at[1], 0, `${m} default start is 0: k0 y`);
  }
});

// ---------------------------------------------------------------- hook: knots
test("hook: length 200, radius 60, turn 90, weight 20, tail 10", () => {
  // centre (-60, -200). turn t point: (-60 + 60 cos t, -200 - 60 sin t). mid at t = 45, end at t = 90.
  const sk = skeleton(["{ id: h, part: hook, with: { length: 200, radius: 60, turn: 90, weight: 20, tail: 10 }, at: [0, 0] }"]);
  knotsAre(stroke(sk, "h"), [
    ["top", 0, 0, 270, 20],
    ["bend", 0, -200, 270, 20],
    ["mid", -60 + 60 * s2, -200 - 60 * s2, 225, 15],
    ["end", -60, -260, 180, 10],
  ], "hook 90");
  close(stroke(sk, "h").knots[2]!.at[0], -17.5735931, "mid x by hand");
  close(stroke(sk, "h").knots[2]!.at[1], -242.4264069, "mid y by hand");
});

test("hook: turn 150 (length 100, radius 40, weight 16, tail 6)", () => {
  // centre (-40, -100). mid t = 75: cos 0.2588190451, sin 0.9659258263. end t = 150: cos -0.8660254038, sin 0.5.
  const sk = skeleton(["{ id: h, part: hook, with: { length: 100, radius: 40, turn: 150, weight: 16, tail: 6 }, at: [0, 0] }"]);
  knotsAre(stroke(sk, "h"), [
    ["top", 0, 0, 270, 16],
    ["bend", 0, -100, 270, 16],
    ["mid", -40 + 40 * 0.2588190451, -100 - 40 * 0.9659258263, 195, 11],
    ["end", -40 - 40 * 0.8660254038, -120, 120, 6],
  ], "hook 150");
  close(stroke(sk, "h").knots[2]!.at[0], -29.6472382, "mid x by hand");
  close(stroke(sk, "h").knots[2]!.at[1], -138.6370331, "mid y by hand");
});

test("hook: turn 60 (length 50, radius 30, weight 10, tail 4)", () => {
  // centre (-30, -50). mid t = 30: (-30 + 30 * 0.8660254, -50 - 15). end t = 60: (-30 + 15, -50 - 30 * 0.8660254).
  const sk = skeleton(["{ id: h, part: hook, with: { length: 50, radius: 30, turn: 60, weight: 10, tail: 4 }, at: [0, 0] }"]);
  knotsAre(stroke(sk, "h"), [
    ["top", 0, 0, 270, 10],
    ["bend", 0, -50, 270, 10],
    ["mid", -30 + 30 * 0.8660254038, -65, 240, 7],
    ["end", -15, -50 - 30 * 0.8660254038, 210, 4],
  ], "hook 60");
});

test("hook: flip horizontal turns the foot to the right (x -> -x, dir -> 180 - dir)", () => {
  const sk = skeleton(["{ id: h, part: hook, flip: horizontal, with: { length: 200, radius: 60, turn: 90, weight: 20, tail: 10 }, at: [0, 0] }"]);
  knotsAre(stroke(sk, "h"), [
    ["top", 0, 0, 270, 20],
    ["bend", 0, -200, 270, 20],
    ["mid", 60 - 60 * s2, -200 - 60 * s2, 315, 15],
    ["end", 60, -260, 0, 10],
  ], "hook flipped");
});

test("hook: defaults are length x_height, radius 0.35 * x_height, tail hairline, weight stem (per master)", () => {
  // x_height 520 (grotesque), so length 520 and radius 0.35 * 520 = 182 in every master. regular: stem 87.36, hairline (grotesque) 0.86 * 87.36 = 75.1296.
  // bold: stem 150.8, hairline 0.72 * 150.8 = 108.576. condensed: stem 82.1184, hairline 0.86 * 82.1184 = 70.621824.
  const want: Record<string, [number, number]> = { regular: [87.36, 75.1296], bold: [150.8, 108.576], condensed: [82.1184, 70.621824] };
  for (const [m, [stem, hair]] of Object.entries(want)) {
    const sk = skeleton(["{ id: h, part: hook, at: [0, 0] }"], m);
    const ks = stroke(sk, "h").knots;
    close(ks[0]!.width, stem, `${m} top width`);
    close(ks[1]!.at[1], -520, `${m} bend y`);
    close(ks[1]!.width, stem, `${m} bend width`);
    close(ks[2]!.width, (stem + hair) / 2, `${m} mid width`);
    close(ks[3]!.width, hair, `${m} end width`);
    close(ks[3]!.at[0], -182, `${m} end x (turn 90 default)`);
    close(ks[3]!.at[1], -520 - 182, `${m} end y`);
    sameAngle(ks[3]!.dir, 180, `${m} end dir`);
  }
});

// ---------------------------------------------------------------- ports
test("arc ports: start and end are the first and last knot; centre is the Part origin", () => {
  const p = (n: string, ref: string) => `{ id: ${n}, part: probe, with: { px: ${ref}.x, py: ${ref}.y, pd: ${ref}.dir, pw: ${ref}.width } }`;
  const pos = (n: string, ref: string) => `{ id: ${n}, part: probe, with: { px: ${ref}.x, py: ${ref}.y } }`;
  const sk = skeleton([
    "{ id: a, part: arc, with: { radius: 100, start: 0, sweep: 180, weight: 20 }, at: [30, 40] }",
    p("ps", "a.start"), p("pe", "a.end"), pos("pc", "a.centre"),
  ]);
  const ps = stroke(sk, "ps").knots[0]!, pe = stroke(sk, "pe").knots[0]!, pc = stroke(sk, "pc").knots[0]!;
  close(ps.at[0], 130, "start x"); close(ps.at[1], 40, "start y"); sameAngle(ps.dir, 90, "start dir"); close(ps.width, 20, "start width");
  close(pe.at[0], -70, "end x"); close(pe.at[1], 40, "end y"); sameAngle(pe.dir, 270, "end dir"); close(pe.width, 20, "end width");
  close(pc.at[0], 30, "centre x"); close(pc.at[1], 40, "centre y");
});

test("hook ports: start is the top, end is the free end, centre is the middle of the foot's arc", () => {
  const p = (n: string, ref: string) => `{ id: ${n}, part: probe, with: { px: ${ref}.x, py: ${ref}.y, pd: ${ref}.dir, pw: ${ref}.width } }`;
  const pos = (n: string, ref: string) => `{ id: ${n}, part: probe, with: { px: ${ref}.x, py: ${ref}.y } }`;
  const sk = skeleton([
    "{ id: h, part: hook, with: { length: 200, radius: 60, turn: 90, weight: 20, tail: 10 }, at: [30, 40] }",
    p("ps", "h.start"), p("pe", "h.end"), pos("pc", "h.centre"),
  ]);
  const ps = stroke(sk, "ps").knots[0]!, pe = stroke(sk, "pe").knots[0]!, pc = stroke(sk, "pc").knots[0]!;
  close(ps.at[0], 30, "start x"); close(ps.at[1], 40, "start y"); sameAngle(ps.dir, 270, "start dir"); close(ps.width, 20, "start width");
  close(pe.at[0], -30, "end x"); close(pe.at[1], -220, "end y"); sameAngle(pe.dir, 180, "end dir"); close(pe.width, 10, "end width");
  close(pc.at[0], 30 - 60, "centre x"); close(pc.at[1], 40 - 200, "centre y");
});

// ---------------------------------------------------------------- the outline stays near the true circle
/** Points along every segment of every contour (cubics sampled at 40 steps per segment). */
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
  const b = boundOf(files(use));
  const p = place(b, "zp", master);
  assert.deepEqual(errors(p.diagnostics).map(format), [], "place must succeed");
  const e = expand(p.skeleton!);
  assert.deepEqual(errors(e.diagnostics).map(format), [], "expand must succeed");
  assert.ok(e.outline);
  return e.outline!;
}
for (const [label, radius, start, sweep, weight] of [
  ["quarter turn", 100, 0, 90, 20],
  ["half turn", 100, 0, 180, 20],
  ["clockwise three quarters", 150, 45, -270, 30],
  ["full circle", 120, 0, 360, 24],
] as const) {
  test(`arc outline stays within 1 unit of the circle at radius +/- weight/2 (${label})`, () => {
    const o = outlineOf([`{ id: a, part: arc, with: { radius: ${radius}, start: ${start}, sweep: ${sweep}, weight: ${weight} }, at: [0, 0] }`]);
    const lo = radius - weight / 2, hi = radius + weight / 2;
    const ds = samples(o).map(([x, y]) => Math.hypot(x, y));
    assert.ok(ds.length > 0, "the outline has points");
    assert.ok(Math.min(...ds) >= lo - 1, `inner edge: smallest distance ${Math.min(...ds)}, expected at least ${lo - 1}`);
    assert.ok(Math.max(...ds) <= hi + 1, `outer edge: largest distance ${Math.max(...ds)}, expected at most ${hi + 1}`);
    // and the stroke really reaches both edges, so it is not collapsed
    assert.ok(Math.min(...ds) <= lo + 1, `inner edge reached: smallest distance ${Math.min(...ds)}`);
    assert.ok(Math.max(...ds) >= hi - 1, `outer edge reached: largest distance ${Math.max(...ds)}`);
  });
}

// ---------------------------------------------------------------- compatibility and determinism
// radius and sweep depend on the master through `stem` so the numbers differ; the structure must not.
const FONT_USE = [
  "{ id: a, part: arc, with: { radius: 3 * stem, start: 45, sweep: 270 }, at: [0, 0] }",
  "{ id: n, part: arc, with: { radius: 4 * stem, start: 90, sweep: -120, weight: hairline }, at: [600, 0] }",
  "{ id: c, part: arc, with: { radius: 2 * stem, sweep: 360 }, at: [1200, 0] }",
  "{ id: h, part: hook, at: [1800, 0] }",
  "{ id: f, part: hook, flip: horizontal, with: { turn: 120, radius: 2 * stem }, at: [2400, 0] }",
];
const shapeOf = (o: Outline) => o.contours.map((c) => `${1 + c.segments.reduce((n, s) => n + (s.type === "line" ? 1 : 3), 0)}:${c.segments.map((s) => s.type).join(",")}`);

test("every master gives the same contours, points and segment types for arc and hook glyphs", () => {
  const b = boundOf(files(FONT_USE));
  const shapes = MASTERS.map((m) => {
    const p = place(b, "zp", m);
    assert.deepEqual(errors(p.diagnostics).map(format), [], `${m}: place`);
    const e = expand(p.skeleton!);
    assert.deepEqual(errors(e.diagnostics).map(format), [], `${m}: expand`);
    assert.ok(e.outline && e.outline.contours.length >= 5, `${m}: has contours`);
    return shapeOf(e.outline!);
  });
  for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0], "same structure as regular");
  // the masters really differ in numbers
  const widths = MASTERS.map((m) => stroke(skeleton(FONT_USE, m), "h").knots[0]!.width);
  assert.ok(new Set(widths).size >= 3, `stem differs between masters: ${widths.join(", ")}`);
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
/** Place and expand; return the formatted errors and messages. Expect at least one. */
function problems(use: string[]) {
  const b = boundOf(files(use));
  const p = place(b, "zp", "regular");
  const ds = [...p.diagnostics];
  if (p.skeleton) ds.push(...expand(p.skeleton).diagnostics);
  return errors(ds);
}
// The contract says sweep 0 is an error "because the knot direction divides by it". YAML alone gives that error from the
// evaluator (division by zero); a sweep beyond 360 needs a check the Part makes itself, for example with sqrt of a negative number.
for (const sweep of [0, 361, -361, 720]) {
  test(`arc: sweep ${sweep} is reported as an error naming the Part`, () => {
    const errs = problems([`{ id: a, part: arc, with: { radius: 100, start: 0, sweep: ${sweep}, weight: 20 }, at: [0, 0] }`]);
    assert.ok(errs.length >= 1, `sweep ${sweep} must be an error`);
    assert.ok(errs.some((d) => /\barc\b/.test(d.message)), `an error message names the Part arc:\n${errs.map(format).join("\n")}`);
    assert.ok(errs.every((d) => d.doc === "Glyph/zp" || d.doc === "Part/arc"), "errors are located in the glyph or the Part");
  });
}
test("arc: sweep exactly 360 and exactly -360 are not errors", () => {
  for (const sweep of [360, -360]) {
    assert.deepEqual(problems([`{ id: a, part: arc, with: { radius: 100, sweep: ${sweep}, weight: 20 }, at: [0, 0] }`]).map(format), []);
  }
});
