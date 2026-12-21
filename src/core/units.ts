// Unit checking (SPEC section 4). `upm` is a length; a bare number is a ratio; an angle is a ratio.
// A literal 0 counts as either, so it has its own unit that adapts to its neighbour.
import { FUNCS } from "./expr.ts";
import type { Node } from "./expr.ts";

export type Unit = "length" | "ratio" | "zero";
export interface Value { v: number; u: Unit }

/** Thrown for a bad expression. The caller adds where it was written. */
export class ExprError extends Error {}

const fits = (a: Unit, b: Unit): Unit | null => (a === "zero" ? b : b === "zero" ? a : a === b ? a : null);
const same = (what: string, us: Unit[]): Unit => {
  let out: Unit = "zero";
  for (const u of us) {
    const next = fits(out, u);
    if (!next) throw new ExprError(`${what} needs arguments of one type, but got a length and a ratio`);
    out = next;
  }
  return out;
};

const call = (fn: string, vs: number[]): number => {
  try { return FUNCS[fn]!(...vs); } catch (e) { throw new ExprError((e as Error).message); }
};

export function evalTyped(n: Node, get: (path: string) => Value): Value {
  switch (n.type) {
    case "num": return { v: n.value, u: n.value === 0 ? "zero" : "ratio" };
    case "ref": return get(n.path);
    case "neg": { const a = evalTyped(n.arg, get); return { v: -a.v, u: a.u }; }
    case "call": {
      const a = n.args.map((x) => evalTyped(x, get));
      const vs = a.map((x) => x.v);
      switch (n.fn) {
        case "min": return { v: Math.min(...vs), u: same("min()", a.map((x) => x.u)) };
        case "max": return { v: Math.max(...vs), u: same("max()", a.map((x) => x.u)) };
        case "abs": return { v: Math.abs(vs[0]!), u: a[0]!.u };
        case "clamp": return { v: Math.min(Math.max(vs[0]!, vs[1]!), vs[2]!), u: same("clamp()", a.map((x) => x.u)) };
        case "lerp": {
          if (a[2]!.u === "length") throw new ExprError("lerp() needs a ratio as its third argument, got a length");
          return { v: vs[0]! + (vs[1]! - vs[0]!) * vs[2]!, u: same("lerp()", [a[0]!.u, a[1]!.u]) };
        }
        case "sin": case "cos": case "sqrt": {
          if (a[0]!.u === "length") throw new ExprError(`${n.fn}() expected ratio, got length`);
          return { v: call(n.fn, vs), u: "ratio" };
        }
        case "atan2": same("atan2()", a.map((x) => x.u)); return { v: call("atan2", vs), u: "ratio" };
        case "hypot": return { v: call("hypot", vs), u: same("hypot()", a.map((x) => x.u)) };
      }
      throw new ExprError(`unknown function ${n.fn}`);
    }
    case "bin": {
      const l = evalTyped(n.left, get), r = evalTyped(n.right, get);
      if (n.op === "+" || n.op === "-") {
        const u = fits(l.u, r.u);
        if (!u) throw new ExprError(`cannot ${n.op === "+" ? "add" : "subtract"} a ${r.u} ${n.op === "+" ? "to" : "from"} a ${l.u}: both sides of "${n.op}" must be the same type (only a literal 0 mixes)`);
        return { v: n.op === "+" ? l.v + r.v : l.v - r.v, u };
      }
      if (n.op === "*") {
        if (l.u === "length" && r.u === "length") throw new ExprError("cannot multiply a length by a length");
        return { v: l.v * r.v, u: l.u === "length" || r.u === "length" ? "length" : l.u === "zero" ? r.u : l.u };
      }
      if (n.op === "/") {
        if (r.v === 0) throw new ExprError("division by zero");
        if (r.u === "length") {
          if (l.u === "ratio") throw new ExprError("cannot divide a ratio by a length");
          return { v: l.v / r.v, u: "ratio" };
        }
        return { v: l.v / r.v, u: l.u };
      }
      throw new ExprError(`unknown operator ${n.op}`);
    }
  }
}

/** True if a value of unit `got` may be used where `want` is required. */
export const accepts = (want: "length" | "ratio", got: Unit) => got === "zero" || got === want;
