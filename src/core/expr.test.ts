// npm install && npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, nonlinear, type Node } from "./expr.ts";

const num = (value: number): Node => ({ type: "num", value });
const ref = (path: string): Node => ({ type: "ref", path });
const bin = (left: Node, op: string, right: Node): Node => ({ type: "bin", op, left, right });
const call = (fn: string, ...args: Node[]): Node => ({ type: "call", fn, args });

test("resolves regardless of definition order", () => {
  const v = resolve({ top: bin(bin(ref("xh"), "+", ref("os")), "-", bin(ref("hair"), "/", num(2))), xh: num(500), os: num(11), hair: num(68) });
  assert.equal(v.top, 477);
});
test("functions", () => {
  const v = resolve({ a: call("clamp", num(9), num(0), num(5)), b: call("lerp", num(10), num(20), num(0.25)) });
  assert.deepEqual(v, { a: 5, b: 12.5 });
});
test("reports the cycle path", () =>
  assert.throws(() => resolve({ z: ref("a.x"), "a.x": ref("b.w"), "b.w": ref("a.x") }), /Cycle: a\.x → b\.w → a\.x/));
test("names the unknown reference and where it is", () =>
  assert.throws(() => resolve({ a: ref("stme") }), /Unknown name "stme" in a/));
test("division by zero", () => assert.throws(() => resolve({ a: bin(num(1), "/", num(0)) }), /division by zero/));
test("flags products of varying tokens, directly or through another name", () => {
  const defs = {
    stem: num(84), contrast: num(0.8), w: num(400),
    ok: bin(num(0.95), "*", ref("stem")), alsoOk: bin(ref("w"), "*", ref("stem")),
    hair: bin(ref("stem"), "*", ref("contrast")), half: bin(ref("hair"), "/", num(2)),
    capped: call("min", ref("stem"), num(90)),
  };
  assert.deepEqual(nonlinear(defs, ["stem", "contrast"]).sort(), ["capped", "hair", "half"]);
});

const peggy: any = await import("peggy" as string).then((m) => m.default ?? m, () => null);
test("grammar", { skip: peggy ? false : "peggy not installed" }, () => {
  const { parse } = peggy.generate(readFileSync(new URL("./expr.peggy", import.meta.url), "utf8"));
  const ev = (src: string) => resolve({ w: num(400), "a.b.x": num(7), out: parse(src) }).out;
  assert.equal(ev("2 + 3 * 4"), 14);
  assert.equal(ev("10 - 4 - 3"), 3);
  assert.equal(ev(" -(w / 2) + .5 "), -199.5);
  assert.equal(ev("a.b.x * 2"), 14);
  assert.equal(ev("max(1, min(9, w), 4)"), 9);
  for (const bad of ["400w", "2 +", "foo(1)", "clamp(1, 2)", "a..b", ""]) assert.throws(() => parse(bad), /./, bad);
});
