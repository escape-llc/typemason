// Evaluate (SPEC section 4): merged expressions in, typed numbers out.
// Bind has already settled every name, reference and unit, so what is left here depends on values
// (division by zero, sqrt of a negative, a result that is not finite). Reports every problem.
import type { Node } from "./expr.ts";
import type { Diagnostic, Expr, Merged } from "./contracts.ts";
import { error, src } from "./project.ts";
import { type Bound, assertBound, findIn } from "./bound.ts";
import { ExprError, type Value, accepts, evalTyped } from "./units.ts";

export interface Resolved {
  tokens: Record<string, Value>;
  params: Record<string, Value>;
  sides: Record<string, Value>;
  filters: Record<string, Record<string, Value>>;
}

/** A failure already reported; callers that depend on it stay quiet. */
class Reported extends Error {}

export const LENGTH_TOKENS = ["x_height", "cap_height", "ascender", "descender", "line_gap"];

/** Evaluate one name in a table of expressions, following references in any order. */
function solver(table: Record<string, Expr>, seed: Record<string, Value>, out: Diagnostic[]) {
  const done = new Map<string, Value>(Object.entries(seed));
  const failed = new Set<string>();
  const stack: string[] = [];
  const get = (name: string): Value => {
    const hit = done.get(name);
    if (hit) return hit;
    if (failed.has(name)) throw new Reported();
    const e = table[name];
    if (!e) throw new ExprError(`unknown name "${name}". Expected a token, a param of this glyph, or upm`);
    const at = stack.indexOf(name);
    if (at >= 0) throw new ExprError(`cycle: ${[...stack.slice(at), name].join(" → ")}`);
    stack.push(name);
    try {
      const v = evalTyped(e.node, get);
      if (!Number.isFinite(v.v)) throw new ExprError("the result is not a finite number");
      done.set(name, v);
      return v;
    } catch (x) {
      failed.add(name);
      if (x instanceof Reported) throw x;
      if (x instanceof ExprError) { out.push(error(e.source, x.message)); throw new Reported(); }
      throw x;
    } finally { stack.pop(); }
  };
  return { get, done };
}

/** Evaluate a merged glyph. `bound` must come from bind. */
export function resolve(bound: Bound, m: Merged, upm?: number): { values?: Resolved; diagnostics: Diagnostic[] } {
  const b = assertBound(bound);
  const find = findIn(b);
  const unit = upm ?? b.upm;
  const out: Diagnostic[] = [];
  for (const [n, e] of Object.entries(m.params)) if (n in m.tokens)
    out.push(error(e.source, `param "${n}" hides the token of the same name. Expected a param name that no token uses (SPEC section 4)`));
  const scope: Record<string, Expr> = { ...m.tokens, ...m.params };       // params win, then tokens
  const s = solver(scope, { upm: { v: unit, u: "length" } }, out);
  const run = (names: string[], f: (n: string, v: Value) => void) => {
    for (const n of names) { try { f(n, s.get(n)); } catch (x) { if (!(x instanceof Reported)) throw x; } }
  };
  const bad = (e: Expr | undefined, msg: string) => { if (e) out.push(error(e.source, msg)); };

  const values: Resolved = { tokens: {}, params: {}, sides: {}, filters: {} };
  run(Object.keys(m.tokens).filter((n) => !(n in m.params)), (n, v) => {
    values.tokens[n] = v;
    if (LENGTH_TOKENS.includes(n) && !accepts("length", v.u)) bad(m.tokens[n], `token "${n}" must be a length, but this is a ratio`);
  });
  run(Object.keys(m.params), (n, v) => { values.params[n] = v; });
  const font = find("Font", b.font);
  for (const n of LENGTH_TOKENS) if (!(n in m.tokens) && font) out.push(error(src(font, "spec.layers"), `layers never define the token "${n}"`));

  const sideScope = solver(m.tokens, { upm: { v: unit, u: "length" } }, out);
  for (const n of Object.keys(m.sides)) {
    // Sides see tokens only; a side may refer to other sides' tokens but not to glyph params.
    const e = m.sides[n]!;
    try {
      const v = evalTyped(e.node, sideScope.get);
      if (!accepts("length", v.u)) bad(e, `side "${n}" must be a length, but this is a ratio`);
      values.sides[n] = v;
    } catch (x) {
      if (x instanceof ExprError) bad(e, x.message); else if (!(x instanceof Reported)) throw x;
    }
  }

  for (const f of m.filters) {
    const def = find("Filter", f.use);
    values.filters[f.name] = {};
    for (const [k, e] of Object.entries(f.with)) {
      try {
        const v = evalTyped(e.node, (p) => s.get(p));
        const want = def?.spec.params?.[k]?.type;
        if (want === "length" && !accepts("length", v.u)) bad(e, `filter "${f.name}" param "${k}" must be a length, but this is a ratio`);
        if ((want === "ratio" || want === "angle" || want === "seed") && !accepts("ratio", v.u)) bad(e, `filter "${f.name}" param "${k}" must be a ratio, but this is a length`);
        values.filters[f.name]![k] = v;
      } catch (x) {
        if (x instanceof ExprError) bad(e, x.message); else if (!(x instanceof Reported)) throw x;
      }
    }
  }
  return { values: out.length ? undefined : values, diagnostics: out };
}

/** Names mentioned in an expression. */
export function refsOf(n: Node): string[] {
  return n.type === "ref" ? [n.path] : n.type === "neg" ? refsOf(n.arg)
    : n.type === "bin" ? [...refsOf(n.left), ...refsOf(n.right)] : n.type === "call" ? n.args.flatMap(refsOf) : [];
}
