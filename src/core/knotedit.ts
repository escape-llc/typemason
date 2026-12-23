import { isMap, isScalar, isSeq, parseDocument, type Node as YNode } from "yaml";
import { resolve, type Defs } from "./expr.ts";
import { parse as parseExpr } from "./expr.parser.js";

/** A drop in font units. An omitted axis is "not moved". */
export interface KnotDrop { x?: number; y?: number }
/** The evaluated value of every name the knot expressions use, for the master being shown. */
export interface KnotEditContext { values: Record<string, number> }
export type KnotEdit = { ok: true; source: string } | { ok: false; errors: string[] };

const RATIO = /^(\d+(?:\.\d+)?|\.\d+)\s*\*\s*([A-Za-z_][A-Za-z0-9_]*)$/;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** The value of an expression for this master, or null when it cannot be evaluated. */
function evaluateExpr(text: string, values: Record<string, number>): number | null {
  try {
    const defs: Defs = { __e: parseExpr(text) };
    for (const [k, v] of Object.entries(values)) defs[k] = { type: "num", value: v };
    return resolve(defs).__e ?? null;
  } catch {
    return null;
  }
}

const get = (n: unknown, key: string): YNode | null => {
  if (!isMap(n)) return null;
  const v = n.get(key, true);
  return (v as YNode | undefined) ?? null;
};

/**
 * Turn a knot drop into a text patch of the Glyph YAML. A coordinate written `<ratio> * <name>` keeps its name and
 * gets a new ratio (drop / value of the name, 3 decimals). Every other form is locked: nothing is written, because
 * sources never hold raw coordinates (SPEC rule 6). Only the one expression changes; all other bytes are kept.
 */
export function planKnotEdit(source: string, glyph: string, instance: string, knotIndex: number, drop: KnotDrop, ctx: KnotEditContext): KnotEdit {
  const fail = (...errors: string[]): KnotEdit => ({ ok: false, errors });
  const doc = parseDocument(source);
  if (doc.errors.length > 0) return fail(`Glyph ${glyph}: the source is not valid YAML: ${doc.errors[0]!.message}`);
  const meta = get(doc.contents, "metadata");
  const name = get(meta, "name");
  if (!isScalar(name) || name.value !== glyph) return fail(`Glyph ${glyph}: not found in this document (it holds ${isScalar(name) ? String(name.value) : "no Glyph"})`);
  const use = get(get(doc.contents, "spec"), "use");
  const inst = isSeq(use) ? use.items.find((i) => isMap(i) && i.get("id") === instance) : undefined;
  if (!inst) return fail(`Glyph ${glyph}: no instance "${instance}" in use`);
  const knots = get(get(inst, "with"), "knots");
  const knot = isSeq(knots) && Number.isInteger(knotIndex) && knotIndex >= 0 ? knots.items[knotIndex] : undefined;
  if (!knot) return fail(`Glyph ${glyph}, instance ${instance}: no knot ${knotIndex}`);
  const nm = get(knot, "name");
  const knotName = isScalar(nm) ? String(nm.value) : String(knotIndex);
  const label = `Glyph ${glyph}, instance ${instance}, knot ${knotName} (#${knotIndex})`;
  const at = get(knot, "at");
  if (!isSeq(at) || at.items.length !== 2) return fail(`${label}: "at" is not a two-item [x, y]`);

  const errors: string[] = [];
  const patches: { start: number; end: number; text: string }[] = [];
  (["x", "y"] as const).forEach((axis, n) => {
    const want = drop[axis];
    if (want === undefined) return;
    const node = at.items[n] as YNode;
    const expr = isScalar(node) ? String(node.value).trim() : "";
    const m = RATIO.exec(expr);
    if (!m) {
      const now = evaluateExpr(expr, ctx.values);
      if (now !== null && Math.abs(now - want) < 1e-6) return; // dropped where it already is: not moved
      errors.push(`${label}: ${axis} is \`${expr}\`, not <ratio> * <name>, so it is locked. Edit it in the YAML.`);
      return;
    }
    const ref = m[2]!, base = ctx.values[ref];
    if (base === undefined) { errors.push(`${label}: ${axis} is \`${expr}\` but the value of ${ref} is not known for this master`); return; }
    const old = Number(m[1]);
    if (Math.abs(old * base - want) < 1e-6) return; // unmoved
    if (base === 0) { errors.push(`${label}: ${axis} is \`${expr}\` but ${ref} is 0 here, so no ratio can be found. It is locked.`); return; }
    const ratio = round3(want / base);
    if (ratio === old) return;
    const range = (node as { range?: [number, number, number] | null }).range;
    if (!range) { errors.push(`${label}: ${axis} has no position in the source`); return; }
    patches.push({ start: range[0], end: range[1], text: `${ratio} * ${ref}` });
  });
  if (errors.length > 0) return { ok: false, errors };
  let out = source;
  for (const p of patches.sort((a, b) => b.start - a.start)) out = out.slice(0, p.start) + p.text + out.slice(p.end);
  return { ok: true, source: out };
}

/**
 * The knots of one Glyph that cannot be dragged, as `${instance}:${knotIndex}` -> reason. A knot is locked when either
 * coordinate is not `<ratio> * <name>`. The reason names the glyph, instance, knot and the expression.
 */
export function knotLocks(source: string, glyph: string): Record<string, string> {
  const out: Record<string, string> = {};
  const doc = parseDocument(source);
  if (doc.errors.length > 0) return out;
  const name = get(get(doc.contents, "metadata"), "name");
  if (!isScalar(name) || name.value !== glyph) return out;
  const use = get(get(doc.contents, "spec"), "use");
  if (!isSeq(use)) return out;
  for (const inst of use.items) {
    if (!isMap(inst)) continue;
    const id = String(inst.get("id"));
    const knots = get(get(inst, "with"), "knots");
    if (!isSeq(knots)) continue;
    knots.items.forEach((knot, n) => {
      const nm = get(knot, "name");
      const at = get(knot, "at");
      const exprs = isSeq(at) ? at.items.map((i) => (isScalar(i) ? String(i.value).trim() : "")) : [];
      const bad = (["x", "y"] as const).map((axis, k) => [axis, exprs[k] ?? ""] as const).filter(([, e]) => !RATIO.test(e));
      if (bad.length === 0) return;
      const what = bad.map(([axis, e]) => `${axis} is \`${e}\``).join(" and ");
      out[`${id}:${n}`] = `Glyph ${glyph}, instance ${id}, knot ${isScalar(nm) ? String(nm.value) : n} (#${n}): ${what}, not <ratio> * <name>, so it is locked. Edit it in the YAML.`;
    });
  }
  return out;
}
