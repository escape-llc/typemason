// Independent tests for issue #153, laws PE08 and PE09 (contract C2: InspectedInstance.paramRows), written without the implementation.
// The sample foundry is loaded from disk like inspect.test.ts does. Font `arcs`, glyph `j`, master `regular`.
//
// Expected numbers are hand arithmetic from the flavors (foundry/flavors/base.yaml and grotesque.yaml, which the arcs Font layers):
//   x_height = 0.52 * 1000 = 520 (grotesque overrides base's 0.5)   descender = -0.42 * 520 = -218.4
//   stem = 0.168 * 520 = 87.36                                      hairline = 0.86 * stem = 75.1296 (grotesque overrides 0.81)
//   overshoot = 0.022 * 520 = 11.44                                 width = 0.5 * x_height = 260 (j.yaml params), r = 0.7 * width = 182
//   hook length = x_height - descender - r - stem / 2 - hairline / 2 + overshoot
//               = 520 + 218.4 - 182 - 43.68 - 37.5648 + 11.44 = 486.5952
//   hook radius = r + stem / 2 = 182 + 43.68 = 225.68
//
// READINGS: `expr` for a default is the Part's `default` text exactly as written in foundry/parts/arcs.yaml (`90`, `stem`, `hairline`);
// a number default written as `90` is compared as the string "90". Row order is the Part's declaration order (arcs.yaml: hook).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as core from "./index.ts";

interface ParamRow { name: string; type: string; given: boolean; expr: string; value: number }
interface Inst { id: string; part: string; params: Record<string, number>; paramRows: ParamRow[] }
interface Insp { instances: Inst[]; scope: Record<string, number> }
interface F { path: string; text: string }

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const FILES: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) => {
  const names = readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort();
  assert.ok(names.length > 0, `vacuous: foundry/${d} is empty`);
  return names.map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") }));
});
const api = core as unknown as {
  load(files: F[], schema: unknown): { project: object; diagnostics: unknown[] };
  bind(project: object, font: string): { bound?: object; diagnostics: { severity: string }[] };
  inspectGlyph(bound: object, glyph: string, master: string): Insp;
};
function inspect(glyph: string, master = "regular"): Insp {
  const l = api.load(FILES, SCHEMA);
  assert.ok(l.project, "load");
  const b = api.bind(l.project, "arcs");
  assert.ok(b.bound, "arcs binds");
  return api.inspectGlyph(b.bound!, glyph, master);
}
const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= 1e-6, `${what}: expected ${want}, got ${got}`);

describe("PE08: paramRows lists every param of the Part drawn, in declaration order", () => {
  const j = inspect("j");
  const hook = j.instances.find((i) => i.id === "hook")!;
  it("j regular: hook rows are length, radius, turn, weight, tail in that order", () => {
    assert.ok(hook, "instance hook exists");
    assert.deepEqual(hook.paramRows.map((r) => r.name), ["length", "radius", "turn", "weight", "tail"]);
  });
  it("types come from the Part's declaration (length, length, angle, length, length)", () => {
    assert.deepEqual(hook.paramRows.map((r) => r.type), ["length", "length", "angle", "length", "length"]);
  });
  const row = (n: string) => hook.paramRows.find((r) => r.name === n)!;
  it("length and radius are given, with the glyph's text and the hand-computed value", () => {
    assert.equal(row("length").given, true);
    assert.equal(row("length").expr, "x_height - descender - r - stem / 2 - hairline / 2 + overshoot");
    near(row("length").value, 486.5952, "length");
    assert.equal(row("radius").given, true);
    assert.equal(row("radius").expr, "r + stem / 2");
    near(row("radius").value, 225.68, "radius");
  });
  it("turn is a default: text 90, value 90 degrees", () => {
    assert.equal(row("turn").given, false);
    assert.equal(row("turn").expr, "90");
    assert.equal(row("turn").value, 90);
  });
  it("weight is a default `stem`, value equal to the scope's stem (87.36)", () => {
    assert.equal(row("weight").given, false);
    assert.equal(row("weight").expr, "stem");
    near(row("weight").value, j.scope["stem"]!, "weight vs scope.stem");
    near(row("weight").value, 87.36, "weight");
  });
  it("tail is a default `hairline`, value equal to the scope's hairline (75.1296)", () => {
    assert.equal(row("tail").given, false);
    assert.equal(row("tail").expr, "hairline");
    near(row("tail").value, j.scope["hairline"]!, "tail vs scope.hairline");
    near(row("tail").value, 75.1296, "tail");
  });
  it("another master changes the values, not the texts (bold has a heavier stem)", () => {
    const b = inspect("j", "bold").instances.find((i) => i.id === "hook")!;
    assert.deepEqual(b.paramRows.map((r) => [r.name, r.given, r.expr]), hook.paramRows.map((r) => [r.name, r.given, r.expr]));
    const bold = inspect("j", "bold");
    near(b.paramRows.find((r) => r.name === "weight")!.value, bold.scope["stem"]!, "bold weight vs bold scope.stem");
    assert.notEqual(b.paramRows.find((r) => r.name === "weight")!.value, row("weight").value);
  });
  it("an instance of a Part with no `with` still lists all its params as defaults (j dot, Part tittle)", () => {
    const dot = j.instances.find((i) => i.id === "dot")!;
    assert.ok(dot, "instance dot exists");
    assert.ok(dot.paramRows.length > 0, "tittle declares params");
    assert.ok(dot.paramRows.every((r) => r.given === false), "none is given");
    assert.equal(new Set(dot.paramRows.map((r) => r.name)).size, dot.paramRows.length);
  });
  it("a knots-typed param never appears: C's body (Part spline, whose only param is `knots`) has no rows", () => {
    const body = inspect("C").instances.find((i) => i.id === "body")!;
    assert.ok(body, "instance body exists");
    assert.equal(body.part, "spline");
    assert.deepEqual(body.paramRows, []);
    for (const g of ["C", "j", "e", "f"]) for (const i of inspect(g).instances) assert.ok(!i.paramRows.some((r) => r.type === "knots" || r.name === "knots"), `${g}.${i.id}`);
  });
  it("every instance of every sample glyph has paramRows, one row per name", () => {
    for (const g of ["C", "j", "e", "f", "G"]) {
      const r = inspect(g);
      assert.ok(r.instances.length > 0, `${g} has instances`);
      for (const i of r.instances) {
        assert.ok(Array.isArray(i.paramRows), `${g}.${i.id} has paramRows`);
        assert.equal(new Set(i.paramRows.map((p) => p.name)).size, i.paramRows.length, `${g}.${i.id} names are unique`);
        for (const p of i.paramRows) assert.ok(Number.isFinite(p.value), `${g}.${i.id}.${p.name} value is a number`);
      }
    }
  });
});

describe("PE09: the existing `params` field is unchanged", () => {
  it("j regular hook params are the evaluated length and radius, and dot has none", () => {
    const j = inspect("j");
    const hook = j.instances.find((i) => i.id === "hook")!;
    assert.deepEqual(Object.keys(hook.params).sort(), ["length", "radius"]);
    near(hook.params["length"]!, 486.5952, "params.length");
    near(hook.params["radius"]!, 225.68, "params.radius");
    assert.deepEqual(j.instances.find((i) => i.id === "dot")!.params, {});
  });
});
