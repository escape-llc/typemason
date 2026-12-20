export type Node =
  | { type: "num"; value: number }
  | { type: "ref"; path: string }
  | { type: "neg"; arg: Node }
  | { type: "bin"; op: string; left: Node; right: Node }
  | { type: "call"; fn: string; args: Node[] };

/** Fully qualified name -> parsed expression, e.g. "s.spine.mid.width". */
export type Defs = Record<string, Node>;

const FUNCS: Record<string, (...a: number[]) => number> = {
  min: Math.min,
  max: Math.max,
  clamp: (v, lo, hi) => Math.min(Math.max(v, lo), hi),
  lerp: (a, b, t) => a + (b - a) * t,
  abs: Math.abs,
};

function evaluate(n: Node, get: (path: string) => number): number {
  switch (n.type) {
    case "num": return n.value;
    case "ref": return get(n.path);
    case "neg": return -evaluate(n.arg, get);
    case "call": return FUNCS[n.fn]!(...n.args.map((a) => evaluate(a, get)));
    case "bin": {
      const l = evaluate(n.left, get), r = evaluate(n.right, get);
      switch (n.op) {
        case "+": return l + r;
        case "-": return l - r;
        case "*": return l * r;
        case "/":
          if (r === 0) throw new Error("division by zero");
          return l / r;
      }
      throw new Error(`unknown operator ${n.op}`);
    }
  }
}

/** Visit every definition after its dependencies; cycles are reported with their path. */
function memo<T>(defs: Defs, compute: (n: Node, get: (p: string) => T) => T): Record<string, T> {
  const done = new Map<string, T>();
  const stack: string[] = [];
  const visit = (name: string): T => {
    if (done.has(name)) return done.get(name)!;
    const from = stack.at(-1);
    if (!Object.hasOwn(defs, name))
      throw new Error(`Unknown name "${name}"${from ? ` in ${from}` : ""}`);
    const at = stack.indexOf(name);
    if (at >= 0) throw new Error(`Cycle: ${[...stack.slice(at), name].join(" → ")}`);
    stack.push(name);
    const value = compute(defs[name]!, visit);
    stack.pop();
    done.set(name, value);
    return value;
  };
  for (const name of Object.keys(defs)) visit(name);
  return Object.fromEntries(done);
}

/** Evaluate every definition for one master. */
export function resolve(defs: Defs): Record<string, number> {
  return memo<number>(defs, (n, get) => {
    const v = evaluate(n, get);
    if (!Number.isFinite(v)) throw new Error("non-finite result");
    return v;
  });
}

type Shape = "constant" | "linear" | "nonlinear";

/**
 * Names whose value may not move linearly as the `varying` tokens do, so
 * in-between weights could drift from the YAML. Conservative by design.
 */
export function nonlinear(defs: Defs, varying: string[]): string[] {
  const vary = new Set(varying);
  const worst = (s: Shape[]): Shape =>
    s.includes("nonlinear") ? "nonlinear" : s.includes("linear") ? "linear" : "constant";
  const times = (a: Shape, b: Shape): Shape =>
    a === "constant" ? b : b === "constant" ? a : "nonlinear";
  const shape = (n: Node, get: (p: string) => Shape): Shape => {
    switch (n.type) {
      case "num": return "constant";
      case "ref": { const s = get(n.path); return vary.has(n.path) ? worst([s, "linear"]) : s; }
      case "neg": return shape(n.arg, get);
      case "bin": {
        const l = shape(n.left, get), r = shape(n.right, get);
        if (n.op === "*") return times(l, r);
        if (n.op === "/") return r === "constant" ? l : "nonlinear";
        return worst([l, r]);
      }
      case "call": {
        const a = n.args.map((x) => shape(x, get));
        if (n.fn === "lerp") return worst([a[0]!, times(worst([a[0]!, a[1]!]), a[2]!)]);
        return worst(a) === "constant" ? "constant" : "nonlinear";
      }
    }
  };
  const shapes = memo<Shape>(defs, shape);
  return Object.keys(shapes).filter((k) => shapes[k] === "nonlinear");
}
