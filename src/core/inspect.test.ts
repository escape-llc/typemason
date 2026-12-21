// Independent tests for issue #81, slice 1 (editor data): the contract is the comment headed "Contract (slice 1)" on issue #81 plus the
// "Contract amendment" (ports, params, attaches, bboxes, advance/lsb/rsb, anchors, pointCount, segment types);
// SPEC.md sections 6 (strokes, ports, attach, contours, the curve handle rule), 8 (space) and the trim sections.
// Written without reading the implementation (src/core/inspect.ts did not exist). Expected values are worked out by hand (the arithmetic
// is in the comments, reusing the arcq/arcd tables of trim-curve.test.ts); none was computed by running code.
//
// API as the tests expect it (the contract; field names the contract leaves open are chosen here and listed in the author's report):
//   inspectGlyph(bound, glyph, master) -> { instances, trims, attaches, diagnostics, bbox, advance, lsb, rsb, anchors }
//     instance: { id, part, kind, closed, params, knots, ports, outline, bbox, pointCount, segmentTypes }
//     bbox: { minX, minY, maxX, maxY }; segmentTypes: one array of "line"|"curve" per contour of the instance
//   listCodepoints(bound, font)        -> [{ codepoint, char, class, glyph, status }]   (font is the Font's name, a string)
//
// Notation. A stroke knot K has position P, direction d (degrees), width w, h = w/2, unit travel u = (cos d, sin d); the right point is
// P + h (sin d, -cos d), the left point P - h (sin d, -cos d). A trim moves a side point S along its own rail to the target line:
// t = cross(B - S, v) / cross(u, v) (rail target B + s v), t = (c - S.y)/u.y (flat y = c), t = (c - S.x)/u.x (flat x = c); new point S + t u.
// Handle rule (SPEC 6), segment P -> Q, d = |PQ|, tangents tP, tQ: M = P + t tP = Q - s tQ with t, s > 0 -> handles tension*t and tension*s.
// The `handleIn/handleOut` of a knot are those handle points on the stroke's centre line (the segment before/after the knot).
// Units: flavor `pl` gives u = 10 font units (upm 1000).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";
import { inspectGlyph, listCodepoints } from "./inspect.ts";

// ---------------------------------------------------------------- the API as the tests expect it
type Pt = readonly [number, number];
interface Diag { severity: "error" | "warning"; message: string; doc: string; path: string; text: string; span: unknown }
interface Knot { name?: string; at: Pt; dir: number; width: number; handleIn?: Pt; handleOut?: Pt }
type Seg = { type: "line"; to: Pt } | { type: "curve"; c1: Pt; c2: Pt; to: Pt };
interface Contour { id: string; start: Pt; segments: Seg[] }
interface PortInfo { name: string; at: Pt; dir?: number; width?: number }
interface Box { minX: number; minY: number; maxX: number; maxY: number }
interface Instance {
  id: string; part: string; kind: "stroke" | "shape"; closed: boolean; params: Record<string, number>;
  knots: Knot[]; ports: PortInfo[]; outline: Contour[]; bbox: Box; pointCount: number; segmentTypes: string[][];
}
interface TrimInfo { instance: string; end: string; side: string; target: string; railFrom: Pt; railTo: Pt; from: Pt; to: Pt }
interface AttachInfo {
  instance: string; ownPort: string; targetInstance: string; targetPort: string; join: string;
  transform: { dx: number; dy: number; angle: number; scale?: number };
}
interface Inspected {
  instances: Instance[]; trims: TrimInfo[]; attaches: AttachInfo[]; diagnostics: Diag[];
  bbox: Box; advance: number; lsb: number; rsb: number; anchors: Record<string, Pt>;
}
interface CodepointEntry { codepoint: number; char: string; class: string; glyph: string; status: string }
interface F { path: string; text: string }
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  buildFont(bound: object): unknown;
  format(d: Diag): string;
}
const core = raw as unknown as Core;
const inspect = inspectGlyph as unknown as (b: object, glyph: string, master: string) => Inspected;
const listCps = listCodepoints as unknown as (b: object, font: string) => CodepointEntry[];

// ---------------------------------------------------------------- helpers
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FONT = "first-slice";
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];
const TOL = 1e-9;

function nonEmpty<T>(items: T[], what: string): T[] {
  if (items.length === 0) throw new Error(`vacuous: ${what} is empty`);
  return items;
}
const SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) =>
  nonEmpty(readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort(), `directory ${d}`)
    .map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") })));
const edit = (files: F[], path: string, from: string, to: string): F[] => {
  assert.ok(files.some((f) => f.path === path), `stale edit: no file ${path}`);
  return files.map((f) => (f.path === path ? (assert.ok(f.text.includes(from), `stale edit: "${from}" not in ${path}`), { ...f, text: f.text.replace(from, to) }) : f));
};
const errorsOf = (ds: Diag[]) => ds.filter((d) => d.severity === "error");
const show = (ds: Diag[]) => ds.map((d) => core.format(d as never)).join("\n");
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const part = (name: string, body: string): F => ({ path: `parts/${name}.yaml`, text: hdr("Part", name) + (body.includes("  params:") ? "" : "  params: {}\n") + body });

const PW = "    w: { type: length, default: 2 * u }\n";
const LN_PARAMS = "  params:\n    dx: { type: length, default: 0 }\n    dy: { type: length, default: 0 }\n" + PW;
const LN_BODY = "  line: { from: [0, 0], to: [dx, dy], width: w, cut: square }\n";
const TEST_PARTS: F[] = [
  { path: "flavors/pl.yaml", text: hdr("Flavor", "pl") + "  type: Style\n  tokens:\n    u: 0.01 * upm\n" },
  // The swap flavor (a Style flavor, so listed on the Font, not on a master): every use of part `ln` draws `lnb` (a copy of ln under another name).
  { path: "flavors/sw.yaml", text: hdr("Flavor", "sw") + "  type: Style\n  parts: { ln: lnb }\n" },
  // A straight line stroke from (0,0) to (dx,dy), width w, square cut.
  part("ln", LN_PARAMS + LN_BODY),
  part("lnb", LN_PARAMS + LN_BODY),
  // A horizontal line with declared ports: mid (dx/2, 0) dir 450 width w; wrap (0, 50) dir 360; plain (0, -50) with no dir or width.
  part("pp", LN_PARAMS.replace("    dy: { type: length, default: 0 }\n", "") + "  line: { from: [0, 0], to: [dx, 0], width: w, cut: square }\n" +
    "  ports:\n    mid: { at: [dx / 2, 0], dir: 450, width: w }\n    wrap: { at: [0, 5 * u], dir: 360 }\n    plain: { at: [0, 0 - 5 * u] }\n"),
  // arcq: K0 (0,0) dir 90, K1 (600,600) dir 0, width 20, tension 0.5.
  part("arcq", "  params:\n" + PW + "  curve:\n    tension: 0.5\n    knots:\n      - { name: a, at: [0, 0], dir: 90, width: w }\n      - { name: b, at: [60 * u, 60 * u], dir: 0, width: w }\n"),
  // A clockwise triangle: an error at expand (SPEC 6: shape points must run counterclockwise).
  part("cwsh", "  shape: { points: [[0, 0], [0, 10 * u], [10 * u, 0]] }\n"),
  part("sh", "  shape: { points: [[0, 0], [10 * u, 0], [0, 10 * u]] }\n"),
];
const withLayer = (files: F[]): F[] => edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", "layers: [base, grotesque, pl]");

interface Opts { anchors?: string; advance?: string }
/** The test glyph "zp": one flow-style line per `use` entry.  */
function zp(use: string[], o: Opts = {}): F[] {
  const text = hdr("Glyph", "zp") + "  use:\n" + use.map((u) => `    - ${u}\n`).join("") +
    (o.anchors ? `  anchors: ${o.anchors}\n` : "") +
    (o.advance ? `  advance: ${o.advance}\n` : "  spacing: { left: straight, right: straight }\n");
  let files: F[] = [...SAMPLE, ...TEST_PARTS, { path: "glyphs/zp.yaml", text }];
  files = edit(files, "fonts/first-slice.yaml", ", s, v]", ", s, v, zp]");
  return withLayer(files);
}
function bound(files: F[]): object {
  const l = core.load(files, SCHEMA);
  assert.ok(l.project, `load failed:\n${show(l.diagnostics)}`);
  const b = core.bind(l.project, FONT);
  assert.deepEqual(errorsOf([...l.diagnostics, ...b.diagnostics]), [], `must bind:\n${show(b.diagnostics)}`);
  assert.ok(b.bound, "a Bound exists");
  return b.bound!;
}
/** Inspect glyph zp in `master`. */
const run = (use: string[], master = "regular", o: Opts = {}): Inspected => inspect(bound(zp(use, o)), "zp", master);

const near = (got: number, want: number, what: string, tol = TOL) => assert.ok(Math.abs(got - want) <= tol, `${what}: expected ${want}, got ${got}`);
const pt = (got: Pt | undefined, want: Pt, what: string, tol = TOL) => {
  assert.ok(got, `${what}: missing`);
  near(got![0], want[0], `${what}.x`, tol);
  near(got![1], want[1], `${what}.y`, tol);
};
const box = (got: Box | undefined, want: Box, what: string) => {
  assert.ok(got, `${what}: missing bbox`);
  near(got!.minX, want.minX, `${what}.minX`);
  near(got!.minY, want.minY, `${what}.minY`);
  near(got!.maxX, want.maxX, `${what}.maxX`);
  near(got!.maxY, want.maxY, `${what}.maxY`);
};
const inst = (r: Inspected, id: string): Instance => {
  const i = r.instances.find((x) => x.id === id);
  assert.ok(i, `no instance "${id}" (has ${r.instances.map((x) => x.id).join(", ")})`);
  return i!;
};
const portOf = (i: Instance, name: string): PortInfo => {
  const p = i.ports.find((x) => x.name === name);
  assert.ok(p, `${i.id}: no port "${name}" (has ${i.ports.map((x) => x.name).join(", ")})`);
  return p!;
};
const trimOf = (r: Inspected, instance: string, end: string, side: string): TrimInfo => {
  const t = r.trims.find((x) => x.instance === instance && x.end === end && x.side === side);
  assert.ok(t, `no trim ${instance}/${end}/${side} (has ${r.trims.map((x) => `${x.instance}/${x.end}/${x.side}`).join(", ")})`);
  return t!;
};
const attachOf = (r: Inspected, instance: string, ownPort: string): AttachInfo => {
  const a = r.attaches.find((x) => x.instance === instance && x.ownPort === ownPort);
  assert.ok(a, `no attach ${instance}.${ownPort} (has ${r.attaches.map((x) => `${x.instance}.${x.ownPort}`).join(", ")})`);
  return a!;
};
/** Both points of a rail/flat line lie on the line `axis = value`, and they are two different points. */
function onFlat(t: TrimInfo, axis: "x" | "y", value: number) {
  const k = axis === "x" ? 0 : 1;
  near(t.railFrom[k], value, `railFrom.${axis}`);
  near(t.railTo[k], value, `railTo.${axis}`);
  assert.ok(Math.abs(t.railFrom[0] - t.railTo[0]) + Math.abs(t.railFrom[1] - t.railTo[1]) > 0, "rail points are distinct");
}
const mod360 = (a: number) => ((a % 360) + 360) % 360;

const ARC = (trim = "", id = "arc") => `{ id: ${id}, part: arcq${trim ? `, trim: [${trim}]` : ""} }`;
const STEM = (trim = "", id = "st") => `{ id: ${id}, part: ln, with: { dy: 50 * u }${trim ? `, trim: [${trim}]` : ""} }`;
const HB = "{ id: hb, part: ln, with: { dx: 100 * u }, at: [-50 * u, 11 * u] }";

// ================================================================ knots
// Line stroke `ln` with dx = 500: knots (0,0) and (500,0), both direction 0 (travel +x), width 20.
test("inspect knots: a line stroke gives its two knots with position, direction and width", () => {
  const r = run(["{ id: bar, part: ln, with: { dx: 50 * u } }"]);
  const i = inst(r, "bar");
  assert.equal(i.kind, "stroke");
  assert.equal(i.closed, false);
  assert.equal(i.knots.length, 2);
  pt(i.knots[0]!.at, [0, 0], "knot0.at");
  pt(i.knots[1]!.at, [500, 0], "knot1.at");
  near(i.knots[0]!.dir, 0, "knot0.dir");
  near(i.knots[1]!.dir, 0, "knot1.dir");
  near(i.knots[0]!.width, 20, "knot0.width");
  near(i.knots[1]!.width, 20, "knot1.width");
});
test("inspect knots: a vertical line stroke (dy = 500) travels at direction 90, from (0,0) to (0,500)", () => {
  const i = inst(run([STEM()]), "st");
  assert.equal(i.knots.length, 2);
  pt(i.knots[0]!.at, [0, 0], "knot0.at");
  pt(i.knots[1]!.at, [0, 500], "knot1.at");
  near(i.knots[0]!.dir, 90, "knot0.dir");
  near(i.knots[1]!.dir, 90, "knot1.dir");
});
test("inspect knots: a stroke placed with `at` reports the placed knot positions", () => {
  // hb: from (0,0) dx = 1000, placed at (-500,110): knots (-500,110) and (500,110).
  const i = inst(run([HB]), "hb");
  pt(i.knots[0]!.at, [-500, 110], "knot0.at");
  pt(i.knots[1]!.at, [500, 110], "knot1.at");
});
test("inspect knots: the curve stroke arcq gives knots a (0,0) dir 90 and b (600,600) dir 0, width 20, with their names", () => {
  const i = inst(run([ARC()]), "arc");
  assert.equal(i.kind, "stroke");
  assert.equal(i.closed, false);
  assert.equal(i.knots.length, 2);
  assert.equal(i.knots[0]!.name, "a");
  assert.equal(i.knots[1]!.name, "b");
  pt(i.knots[0]!.at, [0, 0], "a.at");
  pt(i.knots[1]!.at, [600, 600], "b.at");
  near(i.knots[0]!.dir, 90, "a.dir");
  near(i.knots[1]!.dir, 0, "b.dir");
  near(i.knots[0]!.width, 20, "a.width");
  near(i.knots[1]!.width, 20, "b.width");
});
test("inspect knots: a shape instance has kind \"shape\"", () => {
  const r = run(["{ id: tri, part: sh }"]);
  assert.equal(inst(r, "tri").kind, "shape");
});

// ================================================================ handles
// arcq centre line: P = (0,0) tP = (0,1); Q = (600,600) tQ = (1,0). M = (0,600): t = 600, s = 600, d = 848.5; handles = 0.5 * 600 = 300 (<= d).
// handleOut of knot a = P + 300 tP = (0,300); handleIn of knot b = Q - 300 tQ = (300,600). Open ends: a has no handleIn, b has no handleOut.
test("inspect handles: the curve stroke's knot a has handleOut (0,300) and no handleIn; knot b has handleIn (300,600) and no handleOut", () => {
  const i = inst(run([ARC()]), "arc");
  const [a, b] = i.knots as [Knot, Knot];
  pt(a.handleOut, [0, 300], "a.handleOut");
  assert.equal(a.handleIn, undefined, "a is an open end: no handleIn");
  pt(b.handleIn, [300, 600], "b.handleIn");
  assert.equal(b.handleOut, undefined, "b is an open end: no handleOut");
});
test("inspect handles: a line stroke's knots carry no handles at all", () => {
  const i = inst(run([STEM()]), "st");
  for (const k of i.knots) {
    assert.equal(k.handleIn, undefined, "no handleIn on a line stroke");
    assert.equal(k.handleOut, undefined, "no handleOut on a line stroke");
  }
});
test("inspect handles: the same in the bold master (arcq's size does not depend on the weight layer)", () => {
  const i = inst(run([ARC()], "bold"), "arc");
  pt(i.knots[0]!.handleOut, [0, 300], "a.handleOut");
  pt(i.knots[1]!.handleIn, [300, 600], "b.handleIn");
});

// ================================================================ per-instance outline
// arcq untrimmed contour (trim-curve.test.ts reference): start (10,0); curve to (600,590); line to (600,610); curve to (-10,0); line to (10,0).
test("inspect outline: an instance's outline is exactly its own contours (contour ids equal the instance id)", () => {
  const r = run([HB, ARC(), STEM()]);
  for (const id of ["hb", "arc", "st"]) {
    const o = inst(r, id).outline;
    assert.equal(o.length, 1, `${id}: one contour`);
    assert.ok(o.every((c) => c.id === id), `${id}: only its own contours (got ${o.map((c) => c.id).join(",")})`);
  }
});
test("inspect outline: the arc's outline is the hand-computed contour (start (10,0), right side curve, cap, left side curve, cap)", () => {
  const c = inst(run([ARC()]), "arc").outline[0]!;
  pt(c.start, [10, 0], "start");
  assert.equal(c.segments.length, 4);
  const s = c.segments;
  assert.deepEqual(s.map((x) => x.type), ["curve", "line", "curve", "line"]);
  const c0 = s[0] as Extract<Seg, { type: "curve" }>;
  pt(c0.c1, [10, 295], "[0].c1");
  pt(c0.c2, [305, 590], "[0].c2");
  pt(c0.to, [600, 590], "[0].to");
  pt(s[1]!.to, [600, 610], "[1].to");
  pt(s[3]!.to, [10, 0], "[3].to");
});
test("inspect outline: a line stroke's outline is its four-line rectangle (stem dy = 500, w = 20)", () => {
  // start right (10,0) -> end right (10,500) -> end left (-10,500) -> start left (-10,0) -> back to (10,0).
  const c = inst(run([STEM()]), "st").outline[0]!;
  pt(c.start, [10, 0], "start");
  assert.deepEqual(c.segments.map((x) => x.type), ["line", "line", "line", "line"]);
  pt(c.segments[0]!.to, [10, 500], "[0]");
  pt(c.segments[1]!.to, [-10, 500], "[1]");
  pt(c.segments[2]!.to, [-10, 0], "[2]");
  pt(c.segments[3]!.to, [10, 0], "[3]");
});
test("inspect outline: instances come back in `use` order", () => {
  const r = run([HB, ARC(), STEM()]);
  assert.deepEqual(r.instances.map((x) => x.id), ["hb", "arc", "st"]);
});

// ================================================================ instance bbox, point count, segment types
// Stem (dy 500, w 20): contour corners (10,0) (10,500) (-10,500) (-10,0): x -10..10, y 0..500.
// Arc: right side curve (10,0)-(10,295)-(305,590)-(600,590): x control values 10,10,305,600 and y 0,295,590,590 are monotone, so the true extremes
// are the end points; left side curve (600,610)-(295,610)-(-10,305)-(-10,0): x 600,295,-10,-10 and y 610,610,305,0 monotone as well.
// So the arc's box is x -10..600, y 0..610.
test("inspect bbox: a stem is x -10..10, y 0..500; the arc is x -10..600, y 0..610", () => {
  const r = run([STEM(), ARC()]);
  box(inst(r, "st").bbox, { minX: -10, minY: 0, maxX: 10, maxY: 500 }, "stem");
  box(inst(r, "arc").bbox, { minX: -10, minY: 0, maxX: 600, maxY: 610 }, "arc");
});
test("inspect bbox: a placed stroke's box moves with it (the bar hb: knots (-500,110)..(500,110), w 20: x -500..500, y 100..120)", () => {
  box(inst(run([HB]), "hb").bbox, { minX: -500, minY: 100, maxX: 500, maxY: 120 }, "hb");
});
test("inspect bbox: a trimmed instance's box is the trimmed outline's (the stem's end trimmed to y = 300: y 0..300)", () => {
  const r = run([STEM("{ end: end, to: { y: 30 * u } }")]);
  box(inst(r, "st").bbox, { minX: -10, minY: 0, maxX: 10, maxY: 300 }, "stem");
});
test("inspect glyph bbox: the union of the instance boxes", () => {
  const r = run([STEM(), ARC()]);
  box(r.bbox, { minX: -10, minY: 0, maxX: 600, maxY: 610 }, "glyph");
  const r2 = run([HB, STEM()]);
  box(r2.bbox, { minX: -500, minY: 0, maxX: 500, maxY: 500 }, "glyph hb+st");
});
// Point count as in the UFO (SPEC 9): a line is 1 point, a curve 3 (two handles and the end), the closing point is the contour start (not counted twice).
// Stem: 4 lines = 4 points. Arc: curve 3 + line 1 + curve 3 + line 1 = 8 points.
test("inspect pointCount and segment types: stem 4 points [line x4]; arc 8 points [curve,line,curve,line]", () => {
  const r = run([STEM(), ARC()]);
  assert.equal(inst(r, "st").pointCount, 4);
  assert.deepEqual(inst(r, "st").segmentTypes, [["line", "line", "line", "line"]]);
  assert.equal(inst(r, "arc").pointCount, 8);
  assert.deepEqual(inst(r, "arc").segmentTypes, [["curve", "line", "curve", "line"]]);
});
test("inspect compatibility: pointCount and segment types of every instance are the same in all four masters (SPEC rule 5)", () => {
  const b = bound(zp([STEM(), ARC(), HB]));
  const ref = inspect(b, "zp", "regular");
  for (const m of MASTERS) {
    const r = inspect(b, "zp", m);
    assert.deepEqual(r.instances.map((i) => i.id), ref.instances.map((i) => i.id), `${m}: same instances`);
    for (const i of r.instances) {
      assert.equal(i.pointCount, inst(ref, i.id).pointCount, `${m}/${i.id}: pointCount`);
      assert.deepEqual(i.segmentTypes, inst(ref, i.id).segmentTypes, `${m}/${i.id}: segment types`);
    }
  }
});

// ================================================================ ports (SPEC 6: glyph coordinates, dir reduced to [0,360))
test("inspect ports: a line stroke has automatic ports start and end, with dir and width", () => {
  const i = inst(run([STEM()]), "st");
  pt(portOf(i, "start").at, [0, 0], "start.at");
  pt(portOf(i, "end").at, [0, 500], "end.at");
  near(portOf(i, "start").dir!, 90, "start.dir");
  near(portOf(i, "end").dir!, 90, "end.dir");
  near(portOf(i, "start").width!, 20, "start.width");
  near(portOf(i, "end").width!, 20, "end.width");
});
test("inspect ports: a curve stroke has start, end and its named knots a and b (dir 90 at a, 0 at b)", () => {
  const i = inst(run([ARC()]), "arc");
  for (const n of ["start", "end", "a", "b"]) portOf(i, n);
  pt(portOf(i, "start").at, [0, 0], "start.at");
  pt(portOf(i, "end").at, [600, 600], "end.at");
  pt(portOf(i, "a").at, [0, 0], "a.at");
  pt(portOf(i, "b").at, [600, 600], "b.at");
  near(portOf(i, "start").dir!, 90, "start.dir");
  near(portOf(i, "end").dir!, 0, "end.dir");
  near(portOf(i, "a").dir!, 90, "a.dir");
  near(portOf(i, "b").dir!, 0, "b.dir");
  near(portOf(i, "b").width!, 20, "b.width");
});
test("inspect ports: ports are in glyph coordinates (a placed stroke's ports move with it)", () => {
  // hb at (-500,110), dx 1000: start (-500,110), end (500,110), dir 0, width 20.
  const i = inst(run([HB]), "hb");
  pt(portOf(i, "start").at, [-500, 110], "start.at");
  pt(portOf(i, "end").at, [500, 110], "end.at");
  near(portOf(i, "end").dir!, 0, "end.dir");
});
// pp placed at (100,200), dx = 500: automatic start (100,200) dir 0 w 20, end (600,200) dir 0.
// Declared: mid (100 + 250, 200) = (350,200) dir 450 -> 90, width 20; wrap (100, 200 + 50) = (100,250) dir 360 -> 0; plain (100, 200 - 50) = (100,150), no dir, no width.
test("inspect ports: declared ports are listed in glyph coordinates, with dir reduced to [0,360) (450 -> 90, 360 -> 0)", () => {
  const i = inst(run(["{ id: p, part: pp, with: { dx: 50 * u }, at: [10 * u, 20 * u] }"]), "p");
  pt(portOf(i, "start").at, [100, 200], "start.at");
  pt(portOf(i, "end").at, [600, 200], "end.at");
  pt(portOf(i, "mid").at, [350, 200], "mid.at");
  near(portOf(i, "mid").dir!, 90, "mid.dir");
  near(portOf(i, "mid").width!, 20, "mid.width");
  pt(portOf(i, "wrap").at, [100, 250], "wrap.at");
  near(portOf(i, "wrap").dir!, 0, "wrap.dir");
  pt(portOf(i, "plain").at, [100, 150], "plain.at");
});
test("inspect ports: a declared port without dir or width has neither field", () => {
  const i = inst(run(["{ id: p, part: pp, with: { dx: 50 * u }, at: [10 * u, 20 * u] }"]), "p");
  assert.equal(portOf(i, "plain").dir, undefined);
  assert.equal(portOf(i, "plain").width, undefined);
  assert.equal(portOf(i, "wrap").width, undefined);
});
test("inspect ports: every dir is in [0,360)", () => {
  const r = run(["{ id: p, part: pp, with: { dx: 50 * u }, at: [10 * u, 20 * u] }", ARC(), STEM()]);
  let n = 0;
  for (const i of r.instances) for (const p of i.ports) if (p.dir !== undefined) { n++; assert.ok(p.dir >= 0 && p.dir < 360, `${i.id}.${p.name}.dir = ${p.dir}`); }
  assert.ok(n >= 8, "not vacuous");
});

// ================================================================ params and part name
test("inspect params: an instance reports its resolved `with` values in font units, and its part name", () => {
  const r = run(["{ id: bar, part: ln, with: { dx: 50 * u } }", "{ id: bare, part: sh }"]);
  assert.deepEqual(inst(r, "bar").params, { dx: 500 });
  assert.equal(inst(r, "bar").part, "ln");
  assert.deepEqual(inst(r, "bare").params, {});
});
test("inspect params: the part name is the part finally drawn, after a flavor swap (without the Style flavor sw: ln; with it on the Font: lnb, in every master)", () => {
  const plain = bound(zp([STEM()]));
  assert.equal(inst(inspect(plain, "zp", "regular"), "st").part, "ln");
  assert.equal(inst(inspect(plain, "zp", "bold"), "st").part, "ln");
  const b = bound(edit(zp([STEM()]), "fonts/first-slice.yaml", "layers: [base, grotesque, pl]", "layers: [base, grotesque, pl, sw]"));
  assert.equal(inst(inspect(b, "zp", "regular"), "st").part, "lnb");
  assert.equal(inst(inspect(b, "zp", "bold"), "st").part, "lnb");
  assert.deepEqual(inst(inspect(b, "zp", "bold"), "st").params, { dy: 500 });
});

// ================================================================ attaches
// st: stem dy 500 at the origin: ports start (0,0) dir 90, end (0,500) dir 90. bar: ln with dx = 300: own start (0,0) dir 0, own end (300,0) dir 0.
test("inspect attaches: no attach entries when nothing is attached", () => {
  assert.deepEqual(run([STEM(), ARC()]).attaches, []);
});
test("inspect attaches (butt): bar.start onto st.end is the translation (0,500), angle 0", () => {
  const r = run([STEM(), "{ id: bar, part: ln, with: { dx: 30 * u }, attach: { start: st.end } }"]);
  assert.equal(r.attaches.length, 1);
  const a = attachOf(r, "bar", "start");
  assert.equal(a.targetInstance, "st");
  assert.equal(a.targetPort, "end");
  assert.equal(a.join, "butt");
  near(a.transform.dx, 0, "dx");
  near(a.transform.dy, 500, "dy");
  near(mod360(a.transform.angle), 0, "angle", 1e-6);
  const bar = inst(r, "bar");
  pt(portOf(bar, "start").at, [0, 500], "bar.start");
  pt(portOf(bar, "end").at, [300, 500], "bar.end");
});
test("inspect attaches (butt, other port): bar.end onto st.end is the translation (-300,500)", () => {
  // own end (300,0) must land on (0,500): dx = 0 - 300 = -300, dy = 500 - 0 = 500.
  const r = run([STEM(), "{ id: bar, part: ln, with: { dx: 30 * u }, attach: { end: st.end } }"]);
  const a = attachOf(r, "bar", "end");
  assert.equal(a.ownPort, "end");
  assert.equal(a.targetPort, "end");
  near(a.transform.dx, -300, "dx");
  near(a.transform.dy, 500, "dy");
  near(mod360(a.transform.angle), 0, "angle", 1e-6);
  pt(portOf(inst(r, "bar"), "start").at, [-300, 500], "bar.start");
});
test("inspect attaches (smooth): bar.start (dir 0) onto st.end (dir 90) rotates by 90 degrees about the part origin, then lands at (0,500)", () => {
  // Own start is at the part origin, so the rotation leaves it at (0,0) and the translation is (0,500). The bar now runs up: end (0, 500 + 300) = (0,800), dir 90.
  const r = run([STEM(), "{ id: bar, part: ln, with: { dx: 30 * u }, attach: { start: st.end }, join: smooth }"]);
  const a = attachOf(r, "bar", "start");
  assert.equal(a.join, "smooth");
  near(a.transform.dx, 0, "dx", 1e-6);
  near(a.transform.dy, 500, "dy", 1e-6);
  near(mod360(a.transform.angle), 90, "angle", 1e-6);
  const bar = inst(r, "bar");
  pt(portOf(bar, "end").at, [0, 800], "bar.end", 1e-6);
  near(portOf(bar, "end").dir!, 90, "bar.end.dir", 1e-6);
});
// Two-attach similarity: tg is a stem placed at (100,0): start (100,0), end (100,500). sim: ln with dx = 1000: own start (0,0), own end (1000,0).
// Own vector (1000,0), target vector (0,500): scale = 500/1000 = 0.5, rotation = 90 - 0 = 90 degrees, translation = (100,0) (own start is the origin).
// sim's ports: start (100,0) dir 0 + 90 = 90, width 20 (widths do not change); end (100,500) dir 90.
const SIM = ["{ id: tg, part: ln, with: { dy: 50 * u }, at: [10 * u, 0] }", "{ id: sim, part: ln, with: { dx: 100 * u }, attach: { start: tg.start, end: tg.end } }"];
test("inspect attaches (two ends): the similarity has scale 0.5, angle 90, translation (100,0); one entry per attach", () => {
  const r = run(SIM);
  assert.equal(r.attaches.length, 2);
  for (const own of ["start", "end"]) {
    const a = attachOf(r, "sim", own);
    assert.equal(a.targetInstance, "tg");
    assert.equal(a.targetPort, own);
    near(a.transform.dx, 100, `${own}.dx`, 1e-6);
    near(a.transform.dy, 0, `${own}.dy`, 1e-6);
    near(mod360(a.transform.angle), 90, `${own}.angle`, 1e-6);
    near(a.transform.scale!, 0.5, `${own}.scale`, 1e-9);
  }
});
test("inspect attaches (two ends): the instance's ports and box follow the similarity (start (100,0) dir 90, end (100,500), box x 90..110, y 0..500)", () => {
  const sim = inst(run(SIM), "sim");
  pt(portOf(sim, "start").at, [100, 0], "start.at", 1e-6);
  pt(portOf(sim, "end").at, [100, 500], "end.at", 1e-6);
  near(portOf(sim, "start").dir!, 90, "start.dir", 1e-6);
  near(portOf(sim, "start").width!, 20, "start.width (widths do not change)");
  box(sim.bbox, { minX: 90, minY: 0, maxX: 110, maxY: 500 }, "sim");
});
test("inspect attaches: a single attach carries no scale (or 1)", () => {
  const r = run([STEM(), "{ id: bar, part: ln, with: { dx: 30 * u }, attach: { start: st.end } }"]);
  const s = attachOf(r, "bar", "start").transform.scale;
  assert.ok(s === undefined || Math.abs(s - 1) < TOL, `scale ${s}`);
});

// ================================================================ glyph advance, sidebearings, anchors (SPEC 8)
// An `advance` glyph leaves the outline where it is: stem at (100,0) (x 90..110, y 0..500), advance 30 * u = 300:
// lsb = 90 - 0 = 90, rsb = 300 - 110 = 190. Anchor top = [30 * u, 70 * u] = (300,700).
test("inspect space: an advance glyph reports advance 300, lsb 90 (to the leftmost extent 90), rsb 190 (300 - 110)", () => {
  const r = run(["{ id: s, part: ln, with: { dy: 50 * u }, at: [10 * u, 0] }"], "regular", { advance: "30 * u" });
  assert.equal(r.advance, 300);
  assert.equal(r.lsb, 90);
  assert.equal(r.rsb, 190);
  box(r.bbox, { minX: 90, minY: 0, maxX: 110, maxY: 500 }, "glyph");
});
test("inspect space: a spaced glyph's advance is lsb + width + rsb (bbox width 610 for stem+arc), with non-negative sidebearings", () => {
  const r = run([STEM(), ARC()]);
  assert.ok(r.lsb >= 0 && r.rsb >= 0, `sidebearings ${r.lsb}, ${r.rsb}`);
  near(r.advance, r.lsb + 610 + r.rsb, "advance", 1); // coordinates and advance are rounded once (SPEC 8)
  assert.ok(r.advance > 610, "advance exceeds the ink");
});
test("inspect anchors: resolved anchors are name -> point", () => {
  const r = run([STEM()], "regular", { anchors: "{ top: [30 * u, 70 * u], base: [0, 0] }" });
  pt(r.anchors["top"], [300, 700], "top");
  pt(r.anchors["base"], [0, 0], "base");
  assert.deepEqual(Object.keys(r.anchors).sort(), ["base", "top"]);
});
test("inspect anchors: a glyph with no anchors has an empty map", () => {
  assert.deepEqual(run([STEM()]).anchors, {});
});

// ================================================================ trims
test("inspect trims: no trim entries when nothing is trimmed", () => {
  assert.deepEqual(run([HB, ARC(), STEM()]).trims, []);
});

// Straight trim: the stem's end to the bar's right rail (y = 100). Bar hb: from (-500,110), dx = 1000, width 20, right rail y = 110 - 10 = 100,
// rail segment x -500..500. The stem's end knot (0,500), u = (0,1): right point (10,500), left (-10,500). Both rails hit at y = 100:
// t = cross(B - S, v)/cross(u, v), B = (-500,100), S = (10,500): B - S = (-510,-400), v = (1,0): cross = -510*0 - (-400)*1 = 400; cross(u,v) = 0*0 - 1*1 = -1;
// t = -400 -> (10,100). Left: S = (-10,500): B - S = (-490,-400): cross = 400 -> t = -400 -> (-10,100).
test("inspect trims (straight target): the stem's end trimmed to hb.right gives right (10,500)->(10,100) and left (-10,500)->(-10,100), with the rail y = 100", () => {
  const r = run([HB, STEM("{ end: end, to: hb.right }")]);
  assert.equal(r.trims.length, 2);
  for (const side of ["right", "left"]) {
    const t = trimOf(r, "st", "end", side);
    assert.equal(t.target, "hb", "target is the instance id");
    onFlat(t, "y", 100);
    const xs = [t.railFrom[0], t.railTo[0]].sort((p, q) => p - q);
    near(xs[0]!, -500, "rail left end");
    near(xs[1]!, 500, "rail right end");
  }
  pt(trimOf(r, "st", "end", "right").from, [10, 500], "right.from");
  pt(trimOf(r, "st", "end", "right").to, [10, 100], "right.to");
  pt(trimOf(r, "st", "end", "left").from, [-10, 500], "left.from");
  pt(trimOf(r, "st", "end", "left").to, [-10, 100], "left.to");
});
test("inspect trims (straight target): the instance's outline shows the moved points: end cap now at y = 100", () => {
  const c = inst(run([HB, STEM("{ end: end, to: hb.right }")]), "st").outline[0]!;
  pt(c.segments[0]!.to, [10, 100], "right end point");
  pt(c.segments[1]!.to, [-10, 100], "left end point");
});
test("inspect trims (straight target, bar's left rail y = 120): the end points move to (10,120) and (-10,120)", () => {
  const r = run([HB, STEM("{ end: end, to: hb.left }")]);
  onFlat(trimOf(r, "st", "end", "right"), "y", 120);
  pt(trimOf(r, "st", "end", "right").to, [10, 120], "right.to");
  pt(trimOf(r, "st", "end", "left").to, [-10, 120], "left.to");
});

// Per-side trim: `sides: right` alone gives exactly one entry, the right side.
test("inspect trims (per-side): `sides: right` yields one entry, for the right side only; `sides: left` one entry, the left", () => {
  const r = run([HB, STEM("{ end: end, to: hb.right, sides: right }")]);
  assert.equal(r.trims.length, 1);
  const t = trimOf(r, "st", "end", "right");
  pt(t.from, [10, 500], "from");
  pt(t.to, [10, 100], "to");
  const l = run([HB, STEM("{ end: end, to: hb.right, sides: left }")]);
  assert.equal(l.trims.length, 1);
  pt(trimOf(l, "st", "end", "left").from, [-10, 500], "from");
  pt(trimOf(l, "st", "end", "left").to, [-10, 100], "to");
});
test("inspect trims (per-side): two entries on one end with different targets give one trim each, side by side", () => {
  // right to bar's right rail (y = 100): (10,100); left to bar's left rail (y = 120): (-10,120).
  const r = run([HB, STEM("{ end: end, to: hb.right, sides: right }, { end: end, to: hb.left, sides: left }")]);
  assert.equal(r.trims.length, 2);
  pt(trimOf(r, "st", "end", "right").to, [10, 100], "right.to");
  pt(trimOf(r, "st", "end", "left").to, [-10, 120], "left.to");
  onFlat(trimOf(r, "st", "end", "right"), "y", 100);
  onFlat(trimOf(r, "st", "end", "left"), "y", 120);
});
test("inspect trims (both ends): trimming start and end of one stroke gives entries for each end", () => {
  // stem start to y = 20 (flat): right (10,0) -> (10,20), left (-10,0) -> (-10,20); end to y = 300: (10,500) -> (10,300), (-10,500) -> (-10,300).
  const r = run([STEM("{ end: start, to: { y: 2 * u } }, { end: end, to: { y: 30 * u } }")]);
  assert.equal(r.trims.length, 4);
  pt(trimOf(r, "st", "start", "right").to, [10, 20], "start right");
  pt(trimOf(r, "st", "start", "left").to, [-10, 20], "start left");
  pt(trimOf(r, "st", "end", "right").to, [10, 300], "end right");
  pt(trimOf(r, "st", "end", "left").to, [-10, 300], "end left");
});

// Flat-line trim of a line stroke: end to y = 300: u = (0,1): t = (300 - 500)/1 = -200: right (10,500) -> (10,300), left (-10,500) -> (-10,300).
test("inspect trims (flat line, y): the stem's end trimmed to { y: 300 } has target \"flat y\", the line y = 300 as its rail, and the moved points", () => {
  const r = run([STEM("{ end: end, to: { y: 30 * u } }")]);
  assert.equal(r.trims.length, 2);
  for (const side of ["right", "left"]) {
    const t = trimOf(r, "st", "end", side);
    assert.equal(t.target, "flat y");
    onFlat(t, "y", 300);
  }
  pt(trimOf(r, "st", "end", "right").from, [10, 500], "right.from");
  pt(trimOf(r, "st", "end", "right").to, [10, 300], "right.to");
  pt(trimOf(r, "st", "end", "left").from, [-10, 500], "left.from");
  pt(trimOf(r, "st", "end", "left").to, [-10, 300], "left.to");
});
test("inspect trims (flat line, x): a horizontal bar's end trimmed to { x: 300 } has target \"flat x\" and the line x = 300", () => {
  // bar from (0,0) dx = 500, u = (1,0): right normal (0,-1): right (500,-10), left (500,10); t = 300 - 500 = -200 -> (300,-10) and (300,10).
  const r = run(["{ id: bar, part: ln, with: { dx: 50 * u }, trim: [{ end: end, to: { x: 30 * u } }] }"]);
  assert.equal(r.trims.length, 2);
  const right = trimOf(r, "bar", "end", "right");
  assert.equal(right.target, "flat x");
  onFlat(right, "x", 300);
  pt(right.from, [500, -10], "right.from");
  pt(right.to, [300, -10], "right.to");
  pt(trimOf(r, "bar", "end", "left").from, [500, 10], "left.from");
  pt(trimOf(r, "bar", "end", "left").to, [300, 10], "left.to");
});

// Curve-stroke trim (trim-curve.test.ts): arcq end to x = 500: tangent (1,0): right (600,590) -> (500,590), left (600,610) -> (500,610).
test("inspect trims (curve stroke): the arc's end trimmed to { x: 500 } moves (600,590)->(500,590) and (600,610)->(500,610)", () => {
  const r = run([ARC("{ end: end, to: { x: 50 * u } }")]);
  assert.equal(r.trims.length, 2);
  const right = trimOf(r, "arc", "end", "right");
  assert.equal(right.target, "flat x");
  onFlat(right, "x", 500);
  pt(right.from, [600, 590], "right.from");
  pt(right.to, [500, 590], "right.to");
  pt(trimOf(r, "arc", "end", "left").from, [600, 610], "left.from");
  pt(trimOf(r, "arc", "end", "left").to, [500, 610], "left.to");
});
test("inspect trims (curve stroke): the arc's start trimmed to { y: 100 } moves (10,0)->(10,100) and (-10,0)->(-10,100)", () => {
  const r = run([ARC("{ end: start, to: { y: 10 * u } }")]);
  assert.equal(r.trims.length, 2);
  pt(trimOf(r, "arc", "start", "right").from, [10, 0], "right.from");
  pt(trimOf(r, "arc", "start", "right").to, [10, 100], "right.to");
  pt(trimOf(r, "arc", "start", "left").from, [-10, 0], "left.from");
  pt(trimOf(r, "arc", "start", "left").to, [-10, 100], "left.to");
  // The outline of the instance is the trimmed one (trim-curve.test.ts: start (10,100), first curve c1 (10,345)).
  const c = inst(r, "arc").outline[0]!;
  pt(c.start, [10, 100], "outline start");
  const c0 = c.segments[0] as Extract<Seg, { type: "curve" }>;
  pt(c0.c1, [10, 345], "[0].c1");
});
test("inspect trims (curve stroke): the knots stay the untouched placed knots (a trim moves outline points, not knots)", () => {
  const i = inst(run([ARC("{ end: end, to: { x: 50 * u } }")]), "arc");
  pt(i.knots[1]!.at, [600, 600], "b.at");
  pt(i.knots[0]!.at, [0, 0], "a.at");
});

// ================================================================ a glyph with an error
// Glyph zp: a fine stem `ok` and a clockwise triangle (an expand error, SPEC 6). inspect returns what it could, plus the diagnostics.
test("inspect with an error: the instances that could be built come back, with an error diagnostic", () => {
  const r = run([STEM("", "ok"), "{ id: bad, part: cwsh }"]);
  assert.ok(errorsOf(r.diagnostics).length > 0, "an error diagnostic is reported");
  const ok = inst(r, "ok");
  assert.equal(ok.knots.length, 2);
  pt(ok.knots[1]!.at, [0, 500], "ok.knot1.at");
  assert.equal(ok.outline.length, 1, "ok still has its contour");
  assert.deepEqual(ok.outline[0]!.segments.map((s) => s.type), ["line", "line", "line", "line"]);
  assert.equal(ok.pointCount, 4);
  pt(portOf(ok, "end").at, [0, 500], "ok.end");
});
test("inspect with an error: a glyph with no error has no error diagnostics", () => {
  assert.deepEqual(errorsOf(run([STEM(), ARC()]).diagnostics), []);
});

// ================================================================ determinism and no change to the build
test("inspect is deterministic: two runs on the same input are identical", () => {
  const b = bound(zp([HB, ARC("{ end: end, to: { x: 50 * u } }"), STEM("{ end: end, to: hb.right }"), ...SIM]));
  const a1 = JSON.stringify(inspect(b, "zp", "regular"));
  const a2 = JSON.stringify(inspect(b, "zp", "regular"));
  assert.equal(a1, a2);
  assert.ok(a1.length > 100, "not vacuous");
});
test("inspect does not change buildFont: its result is byte-identical before and after inspecting the same Bound", () => {
  const b = bound(zp([HB, ARC("{ end: end, to: { x: 50 * u } }"), STEM("{ end: end, to: hb.right }")]));
  const before = JSON.stringify(core.buildFont(b));
  inspect(b, "zp", "regular");
  inspect(b, "zp", "bold");
  const after = JSON.stringify(core.buildFont(b));
  assert.ok(before.includes("masters"), "buildFont built something");
  assert.equal(after, before);
});

// ================================================================ listCodepoints
// A font of seven small glyphs (each one stem), one per Unicode class, plus .notdef and space from the sample:
//   tup U+0041 A, tlow U+0061 a, tdig U+0035 5, tbang U+0021 !, tplus U+002B +, tmark U+0301 (combining acute), tbad U+0042 B (an error glyph).
function cpFiles(): F[] {
  const g = (name: string, cp: string, body = "{ id: s, part: ln, with: { dy: 50 * u } }") => ({
    path: `glyphs/${name}.yaml`,
    text: hdr("Glyph", name) + `  unicodes: [${cp}]\n  use:\n    - ${body}\n  spacing: { left: straight, right: straight }\n`,
  });
  let files: F[] = [...SAMPLE, ...TEST_PARTS,
    g("tup", "U+0041"), g("tlow", "U+0062"), g("tdig", "U+0035"), g("tbang", "U+0021"), g("tplus", "U+002B"), g("tmark", "U+0301"),
    g("tbad", "U+0042", "{ id: bad, part: cwsh }")];
  files = edit(files, "fonts/first-slice.yaml", "glyphs: [.notdef, space, H, O, a, e, n, o, s, v]", "glyphs: [.notdef, space, H, O, a, e, n, o, s, v, tup, tlow, tdig, tbang, tplus, tmark, tbad]");
  return withLayer(files);
}
const cps = (): CodepointEntry[] => listCps(bound(cpFiles()), FONT);
const entry = (l: CodepointEntry[], cp: number): CodepointEntry => {
  const e = l.find((x) => x.codepoint === cp);
  assert.ok(e, `no entry for U+${cp.toString(16).toUpperCase().padStart(4, "0")}`);
  return e!;
};

test("listCodepoints classes: A letter-upper, a letter-lower, 5 digit, ! punctuation, + symbol, U+0301 mark", () => {
  const l = cps();
  assert.equal(entry(l, 0x41).class, "letter-upper");
  assert.equal(entry(l, 0x61).class, "letter-lower");
  assert.equal(entry(l, 0x35).class, "digit");
  assert.equal(entry(l, 0x21).class, "punctuation");
  assert.equal(entry(l, 0x2b).class, "symbol");
  assert.equal(entry(l, 0x301).class, "mark");
});
test("listCodepoints: each entry names its glyph and the character", () => {
  const l = cps();
  const want: [number, string, string][] = [[0x41, "tup", "A"], [0x62, "tlow", "b"], [0x35, "tdig", "5"], [0x21, "tbang", "!"], [0x2b, "tplus", "+"], [0x301, "tmark", "\u0301"]];
  for (const [cp, glyph, ch] of want) {
    assert.equal(entry(l, cp).glyph, glyph, `U+${cp.toString(16)} glyph`);
    assert.equal(entry(l, cp).char, ch, `U+${cp.toString(16)} char`);
  }
});
test("listCodepoints status: built glyphs are \"built\", a glyph with an error is \"error\"", () => {
  const l = cps();
  for (const cp of [0x41, 0x61, 0x62, 0x35, 0x21, 0x2b, 0x301]) assert.equal(entry(l, cp).status, "built", `U+${cp.toString(16)}`);
  assert.equal(entry(l, 0x42).status, "error");
  assert.equal(entry(l, 0x42).glyph, "tbad");
});
test("listCodepoints status: a printable ASCII codepoint with no glyph (C, U+0043; ~, U+007E) is \"missing\"", () => {
  const l = cps();
  assert.equal(entry(l, 0x43).status, "missing");
  assert.equal(entry(l, 0x7e).status, "missing");
  assert.equal(entry(l, 0x43).class, "letter-upper", "a missing entry still has its class");
  assert.equal(entry(l, 0x43).char, "C");
});
test("listCodepoints missing: every printable ASCII codepoint U+0021..U+007E appears exactly once; none outside U+0020..U+007E is \"missing\"", () => {
  const l = cps();
  for (let cp = 0x21; cp <= 0x7e; cp++) assert.equal(l.filter((x) => x.codepoint === cp).length, 1, `U+${cp.toString(16)} appears once`);
  assert.deepEqual(l.filter((x) => x.status === "missing" && (x.codepoint < 0x20 || x.codepoint > 0x7e)), []);
  // Of the 94 codepoints U+0021..U+007E, 14 are listed: the test glyphs A B b 5 ! + and the sample glyphs H O a e n o s v (U+0048 U+004F U+0061 U+0065 U+006E U+006F U+0073 U+0076): 80 are missing.
  assert.equal(l.filter((x) => x.status === "missing" && x.codepoint >= 0x21 && x.codepoint <= 0x7e).length, 94 - 14);
});
test("listCodepoints ordering: entries come in ascending codepoint order, no duplicates", () => {
  const l = cps();
  assert.ok(l.length > 90, "not vacuous");
  for (let i = 1; i < l.length; i++) assert.ok(l[i - 1]!.codepoint < l[i]!.codepoint, `entry ${i}: U+${l[i - 1]!.codepoint.toString(16)} before U+${l[i]!.codepoint.toString(16)}`);
  assert.equal(l[l.length - 1]!.codepoint, 0x301, "the combining mark, the highest listed, comes last");
});
test("listCodepoints is deterministic and does not change buildFont", () => {
  const b = bound(zp([ARC(), STEM()]));
  const before = JSON.stringify(core.buildFont(b));
  const a = JSON.stringify(listCps(b, FONT));
  assert.equal(JSON.stringify(listCps(b, FONT)), a);
  assert.equal(JSON.stringify(core.buildFont(b)), before);
});
