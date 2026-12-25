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
 * coordinate is not `<ratio> * <name>`. The reason names the knot and the expression.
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
      out[`${id}:${n}`] = `Knot ${isScalar(nm) ? String(nm.value) : n}: ${what}, not <ratio> * <name>. Not draggable; edit it in the YAML.`;
    });
  }
  return out;
}

const PLAIN = /^-?(\d+(?:\.\d+)?|\.\d+)$/;
const fmt = (n: number) => String(round3(n));
/** An angle in degrees reduced into [0, 360), 3 decimals. */
const normDir = (d: number) => { const r = round3(((d % 360) + 360) % 360); return r >= 360 ? 0 : r; };
const sameAngle = (a: number, b: number) => { const d = Math.abs((((a - b) % 360) + 540) % 360 - 180); return Math.abs(180 - d) < 1e-6 || d < 1e-6; };

/** A change of a knot's handle direction (`dir`) and/or handle length (`tension`). Both are written as plain decimals. */
export interface KnotHandleEdit { dir?: number; tension?: number }

/**
 * Write a knot's `dir` and `tension` into the Glyph YAML. A value that is not a plain number (a name or a formula) is
 * locked: nothing is written for the whole call. A missing `tension` is added after the knot's last pair.
 */
export function planKnotHandleEdit(source: string, glyph: string, instance: string, knotIndex: number, edit: KnotHandleEdit, ctx: KnotEditContext): KnotEdit {
  const fail = (...errors: string[]): KnotEdit => ({ ok: false, errors });
  const doc = parseDocument(source);
  if (doc.errors.length > 0) return fail(`Glyph ${glyph}: the source is not valid YAML: ${doc.errors[0]!.message}`);
  const name = get(get(doc.contents, "metadata"), "name");
  if (!isScalar(name) || name.value !== glyph) return fail(`Glyph ${glyph}: not found in this document (it holds ${isScalar(name) ? String(name.value) : "no Glyph"})`);
  const use = get(get(doc.contents, "spec"), "use");
  const inst = isSeq(use) ? use.items.find((i) => isMap(i) && i.get("id") === instance) : undefined;
  if (!inst) return fail(`Glyph ${glyph}: no instance "${instance}" in use`);
  const knots = get(get(inst, "with"), "knots");
  const knot = isSeq(knots) && Number.isInteger(knotIndex) && knotIndex >= 0 ? knots.items[knotIndex] : undefined;
  if (!knot || !isMap(knot)) return fail(`Glyph ${glyph}, instance ${instance}: no knot ${knotIndex}`);
  const nm = get(knot, "name");
  const label = `Glyph ${glyph}, instance ${instance}, knot ${isScalar(nm) ? String(nm.value) : knotIndex} (#${knotIndex})`;
  const errors: string[] = [];
  const patches: { start: number; end: number; text: string }[] = [];
  const range = (n: unknown) => (n as { range?: [number, number, number] | null }).range ?? null;

  const field = (key: "dir" | "tension", want: number, value: string, same: (now: number) => boolean) => {
    if (!Number.isFinite(want)) { errors.push(`${label}: ${key} ${String(want)} is not a finite number`); return; }
    if (key === "tension" && want < 0) { errors.push(`${label}: tension ${want} is negative; expected 0 or more`); return; }
    const node = get(knot, key);
    if (!node) {
      if (key === "dir") { errors.push(`${label}: no dir to edit`); return; }
      const pairs = knot.items;
      const last = pairs[pairs.length - 1];
      const end = last ? range(last.value ?? last.key)?.[1] ?? null : null;
      if (end === null) { errors.push(`${label}: no position in the source`); return; }
      if (knot.flow) patches.push({ start: end, end, text: `, tension: ${value}` });
      else {
        const k = range(pairs[0]!.key)?.[0] ?? 0;
        const indent = " ".repeat(k - (source.lastIndexOf("\n", k - 1) + 1));
        const eol = source.indexOf("\n", end);
        const at = eol < 0 ? source.length : eol;
        patches.push({ start: at, end: at, text: `\n${indent}tension: ${value}` });
      }
      return;
    }
    const expr = isScalar(node) ? String(node.value).trim() : "";
    if (!PLAIN.test(expr)) {
      const now = evaluateExpr(expr, ctx.values);
      if (now !== null && same(now)) return;
      errors.push(`${label}: ${key} is \`${expr}\`, not a plain number. Locked. Edit it in the YAML.`);
      return;
    }
    if (same(Number(expr)) && String(Number(expr)) === value) return;
    if (same(Number(expr))) return;
    const r = range(node);
    if (!r) { errors.push(`${label}: ${key} has no position in the source`); return; }
    patches.push({ start: r[0], end: r[1], text: value });
  };
  if (edit.dir !== undefined) { const d = normDir(edit.dir); field("dir", edit.dir, fmt(d), (now) => sameAngle(now, d)); }
  if (edit.tension !== undefined) { const t = round3(edit.tension); field("tension", edit.tension, fmt(t), (now) => Math.abs(now - t) < 1e-6 || round3(now) === t); }
  if (errors.length > 0) return { ok: false, errors };
  let out = source;
  for (const p of patches.sort((a, b) => b.start - a.start)) out = out.slice(0, p.start) + p.text + out.slice(p.end);
  return { ok: true, source: out };
}

/** Where a dragged handle leaves the knot: its new `dir` and `tension`. Points are in glyph units. */
export function dragHandle(knot: { at: readonly [number, number]; dir: number; tension: number }, side: "in" | "out", from: readonly [number, number], to: readonly [number, number]):
  { ok: true; dir: number; tension: number } | { ok: false; error: string } {
  const len = (p: readonly [number, number]) => Math.hypot(p[0] - knot.at[0], p[1] - knot.at[1]);
  const lt = len(to), lf = len(from);
  if (lt === 0) return { ok: false, error: "The handle was dropped on its knot, so it has no direction." };
  if (lf === 0) return { ok: false, error: "The handle started on its knot, so there is no length to compare." };
  if (knot.tension === 0) return { ok: false, error: "The knot's tension is 0, so the handle has no length to scale. Edit it in the YAML." };
  const dx = to[0] - knot.at[0], dy = to[1] - knot.at[1];
  const angle = (Math.atan2(side === "out" ? dy : -dy, side === "out" ? dx : -dx) * 180) / Math.PI;
  return { ok: true, dir: normDir(angle), tension: round3((knot.tension * lt) / lf) };
}

/** The angle steps offered in the editor, in degrees, and the one used until the person picks another. */
export const ANGLE_STEPS = [5, 15, 45] as const;
export const DEFAULT_ANGLE_STEP = 15;
/** Handle length (tension) always moves in whole steps of this size. */
export const TENSION_STEP = 0.05;

export type Snapped = { ok: true; value: number } | { ok: false; error: string };
const badStep = (step: number): Snapped | null => (Number.isFinite(step) && step > 0 ? null : { ok: false, error: `The snap step ${String(step)} must be a number above 0.` });
/** Nearest whole step, a tie going up. */
const nearest = (v: number, step: number) => Math.floor(v / step + 0.5) * step;

/** Snap a direction to the nearest multiple of `step` degrees, in [0,360) (360 becomes 0), at 3 decimals. */
export function snapDir(dir: number, step: number): Snapped {
  const bad = badStep(step);
  if (bad) return bad;
  return { ok: true, value: normDir(nearest(normDir(dir), step)) };
}

/** Snap a tension to the nearest multiple of `step`, at 3 decimals. Never below one step: a tension of 0 could not be dragged again. */
export function snapTension(tension: number, step: number): Snapped {
  const bad = badStep(step);
  if (bad) return bad;
  return { ok: true, value: Math.max(round3(step), round3(nearest(tension, step))) };
}

/** Snap the result of `dragHandle`. A refused drag passes through unchanged. */
export function snapHandleDrag(drag: ReturnType<typeof dragHandle>, steps: { angleStep: number; tensionStep: number }): ReturnType<typeof dragHandle> {
  if (!drag.ok) return drag;
  const d = snapDir(drag.dir, steps.angleStep);
  if (!d.ok) return d;
  const t = snapTension(drag.tension, steps.tensionStep);
  if (!t.ok) return t;
  return { ok: true, dir: d.value, tension: t.value };
}
