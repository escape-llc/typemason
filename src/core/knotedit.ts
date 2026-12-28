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

/** The fields of one corner side (SPEC section 5). Only the fields given are edited. */
export interface KnotSideEdit { turn?: number; scale?: number }
/**
 * A change of a knot's handle direction (`dir`), handle length (`tension`), corner sides (`in`, `out`) or `smooth: true`, which
 * deletes both sides. `smooth` cannot be combined with the others; `smooth: false` is the same as leaving it out. All are written as plain decimals.
 */
export interface KnotHandleEdit { dir?: number; tension?: number; in?: KnotSideEdit; out?: KnotSideEdit; smooth?: boolean }

type Patch = { start: number; end: number; text: string; seq: number };
const rangeOf = (n: unknown) => (n as { range?: [number, number, number] | null } | null | undefined)?.range ?? null;
/** Where a node's text ends. A block map ends where its last pair ends. */
function endOf(n: unknown): number | null {
  if (isMap(n) && !n.flow) {
    const last = n.items[n.items.length - 1];
    return last ? endOf(last.value ?? last.key) : rangeOf(n)?.[1] ?? null;
  }
  return rangeOf(n)?.[1] ?? null;
}

/**
 * Write a knot's `dir`, `tension`, `in` and `out` into the Glyph YAML, or delete `in` and `out` (`smooth`). A value that is not a
 * plain number (a name or a formula) is locked unless it already equals the wanted value: nothing is written for the whole call.
 * A missing field is added after the last pair of its knot or map. A missing turn counts as 0 and a missing scale as 1: asking
 * for those writes nothing.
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
  const patches: Patch[] = [];
  const put = (start: number, end: number, text: string) => patches.push({ start, end, text, seq: patches.length });
  const range = rangeOf;
  /** Add `texts` (`key: value`) after the last pair of a map: inside a flow map after its last pair, in a block map as new lines at its key indent. */
  const append = (map: typeof knot, texts: string[], what: string) => {
    const pairs = map.items;
    const last = pairs[pairs.length - 1];
    const end = last ? endOf(last.value ?? last.key) : null;
    if (end === null) { errors.push(`${label}: ${what} has no position in the source`); return; }
    if (map.flow) put(end, end, texts.map((t) => `, ${t}`).join(""));
    else {
      const k = range(pairs[0]!.key)?.[0] ?? 0;
      const indent = " ".repeat(k - (source.lastIndexOf("\n", k - 1) + 1));
      const eol = source.indexOf("\n", end);
      const at = eol < 0 ? source.length : eol;
      put(at, at, texts.map((t) => `\n${indent}${t}`).join(""));
    }
  };

  const field = (key: "dir" | "tension", want: number, value: string, same: (now: number) => boolean) => {
    if (!Number.isFinite(want)) { errors.push(`${label}: ${key} ${String(want)} is not a finite number`); return; }
    if (key === "tension" && want < 0) { errors.push(`${label}: tension ${want} is negative; expected 0 or more`); return; }
    const node = get(knot, key);
    if (!node) {
      if (key === "dir") { errors.push(`${label}: no dir to edit`); return; }
      append(knot, [`tension: ${value}`], "the knot");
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
    put(r[0], r[1], value);
  };

  /** Edit the fields given of one corner side. A missing turn counts as 0 and a missing scale as 1: such an edit writes nothing. */
  const side = (which: "in" | "out", want: KnotSideEdit) => {
    const fields = (["turn", "scale"] as const).filter((f) => want[f] !== undefined);
    if (fields.length === 0) return;
    let bad = false;
    for (const f of fields) {
      const v = want[f]!;
      if (!Number.isFinite(v)) { errors.push(`${label}: ${which}.${f} ${String(v)} is not a finite number`); bad = true; }
      else if (f === "scale" && v < 0) { errors.push(`${label}: ${which}.scale ${v} is negative; expected 0 or more`); bad = true; }
    }
    if (bad) return;
    const dflt = { turn: 0, scale: 1 };
    const node = get(knot, which);
    if (node && !isMap(node)) { errors.push(`${label}: ${which} is not a map of turn and scale`); return; }
    const adds: string[] = [];
    for (const f of fields) {
      const v = round3(want[f]!);
      const cur = node ? get(node, f) : null;
      // A field missing from an existing side counts as its default (turn 0, scale 1): asking for that writes nothing.
      // A side missing altogether is written as asked (the frozen test "a new field: -0 as 0" requires `out: { turn: 0 }`).
      if (!cur) { if (!node || v !== dflt[f]) adds.push(`${f}: ${fmt(v)}`); continue; }
      const expr = isScalar(cur) ? String(cur.value).trim() : "";
      const sameNow = (now: number) => Math.abs(now - v) < 1e-6 || round3(now) === v;
      if (!PLAIN.test(expr)) {
        const now = evaluateExpr(expr, ctx.values);
        if (now !== null && sameNow(now)) continue;
        errors.push(`${label}: ${which}.${f} is \`${expr}\`, not a plain number. Locked. Edit it in the YAML.`);
        continue;
      }
      if (sameNow(Number(expr))) continue;
      const r = range(cur);
      if (!r) { errors.push(`${label}: ${which}.${f} has no position in the source`); continue; }
      put(r[0], r[1], fmt(v));
    }
    if (adds.length === 0) return;
    if (node && isMap(node)) append(node as typeof knot, adds, `${which}`);
    else append(knot, [`${which}: { ${adds.join(", ")} }`], "the knot");
  };

  /** Delete `in` and `out` whole: in a flow map with one separator, in a block map with their lines. */
  const makeSmooth = () => {
    const items = knot.items;
    const del = items.map((p) => isScalar(p.key) && (p.key.value === "in" || p.key.value === "out"));
    if (!del.some(Boolean)) return;
    if (knot.flow) {
      const startOf = (i: number) => range(items[i]!.key)?.[0] ?? null;
      const stopOf = (i: number) => endOf(items[i]!.value ?? items[i]!.key);
      let lead = 0;
      while (lead < items.length && del[lead]) lead++;
      if (lead === items.length) { errors.push(`${label}: nothing would be left of the knot`); return; }
      if (lead > 0) {
        const a = startOf(0), b = startOf(lead);
        if (a === null || b === null) { errors.push(`${label}: no position in the source`); return; }
        put(a, b, "");
      }
      for (let i = lead + 1; i < items.length; i++) {
        if (!del[i]) continue;
        const a = stopOf(i - 1), b = stopOf(i);
        if (a === null || b === null) { errors.push(`${label}: no position in the source`); return; }
        put(a, b, "");
      }
      return;
    }
    items.forEach((p, i) => {
      if (!del[i]) return;
      const ks = range(p.key)?.[0], e = endOf(p.value ?? p.key);
      if (ks === undefined || ks === null || e === null) { errors.push(`${label}: no position in the source`); return; }
      const ls = source.lastIndexOf("\n", ks - 1) + 1;
      if (source.slice(ls, ks).trim() !== "") { errors.push(`${label}: ${String((p.key as { value?: unknown }).value)} shares its line with other text, so it cannot be deleted. Edit it in the YAML.`); return; }
      const eol = source.indexOf("\n", e);
      put(ls, eol < 0 ? source.length : eol + 1, "");
    });
  };

  if (edit.smooth === true) {
    if (edit.dir !== undefined || edit.tension !== undefined || edit.in !== undefined || edit.out !== undefined) return fail(`${label}: smooth cannot be combined with dir, tension, in or out`);
    makeSmooth();
  } else {
    if (edit.dir !== undefined) { const d = normDir(edit.dir); field("dir", edit.dir, fmt(d), (now) => sameAngle(now, d)); }
    if (edit.tension !== undefined) { const t = round3(edit.tension); field("tension", edit.tension, fmt(t), (now) => Math.abs(now - t) < 1e-6 || round3(now) === t); }
    if (edit.in !== undefined) side("in", edit.in);
    if (edit.out !== undefined) side("out", edit.out);
  }
  if (errors.length > 0) return { ok: false, errors };
  let out = source;
  // Back to front, so earlier offsets stay true; inserts at one spot keep the order they were planned in.
  for (const p of patches.sort((a, b) => b.start - a.start || b.seq - a.seq)) out = out.slice(0, p.start) + p.text + out.slice(p.end);
  return { ok: true, source: out };
}

/** An angle reduced into (-180, 180], 3 decimals, never -0. */
const halfTurn = (d: number) => {
  let r = ((d % 360) + 360) % 360;
  if (r > 180) r -= 360;
  r = round3(r);
  return r <= -180 ? 180 : r + 0;
};

/** The knot a drag needs: where it is, its dir and tension, and the corner sides as placed (only the fields given). */
export interface DraggedKnot {
  at: readonly [number, number]; dir: number; tension: number;
  in?: { turn?: number; scale?: number }; out?: { turn?: number; scale?: number };
}

/** Where a dragged handle leaves the knot: its new `dir` and `tension`. Points are in glyph units. */
export function dragHandle(knot: DraggedKnot, side: "in" | "out", from: readonly [number, number], to: readonly [number, number]):
  { ok: true; dir: number; tension: number } | { ok: false; error: string } {
  const len = (p: readonly [number, number]) => Math.hypot(p[0] - knot.at[0], p[1] - knot.at[1]);
  const lt = len(to), lf = len(from);
  if (lt === 0) return { ok: false, error: "The handle was dropped on its knot, so it has no direction." };
  if (lf === 0) return { ok: false, error: "The handle started on its knot, so there is no length to compare." };
  if (knot.tension === 0) return { ok: false, error: "The knot's tension is 0, so the handle has no length to scale. Edit it in the YAML." };
  const dx = to[0] - knot.at[0], dy = to[1] - knot.at[1];
  const angle = (Math.atan2(side === "out" ? dy : -dy, side === "out" ? dx : -dx) * 180) / Math.PI;
  // A corner side's handle points along dir + turn, so the knot's dir is the handle angle minus the dragged side's turn.
  return { ok: true, dir: normDir(angle - (knot[side]?.turn ?? 0)), tension: round3((knot.tension * lt) / lf) };
}

/** Where an unlocked drag leaves the handle: the dragged side's new `turn` (in (-180, 180]) and `scale`. */
export type CornerDrag = { ok: true; turn: number; scale: number } | { ok: false; error: string };

/**
 * Drag a handle with the tangents unlocked: the knot's `dir` and `tension` stay, the dragged side's `turn` follows the handle's
 * angle and its `scale` the handle's length (relative to the side's scale, else 1). Points are in glyph units.
 */
export function dragCornerHandle(knot: DraggedKnot, side: "in" | "out", from: readonly [number, number], to: readonly [number, number]): CornerDrag {
  const len = (p: readonly [number, number]) => Math.hypot(p[0] - knot.at[0], p[1] - knot.at[1]);
  const lt = len(to), lf = len(from);
  if (lt === 0) return { ok: false, error: "The handle was dropped on its knot, so it has no direction." };
  if (lf === 0) return { ok: false, error: "The handle started on its knot, so there is no length to compare." };
  if (knot.tension === 0) return { ok: false, error: "The knot's tension is 0, so the handle has no length to scale. Edit it in the YAML." };
  const base = knot[side]?.scale ?? 1;
  if (base === 0) return { ok: false, error: `The ${side} side's scale is 0, so the handle has no length to scale. Edit it in the YAML.` };
  const dx = to[0] - knot.at[0], dy = to[1] - knot.at[1];
  const angle = (Math.atan2(side === "out" ? dy : -dy, side === "out" ? dx : -dx) * 180) / Math.PI;
  return { ok: true, turn: halfTurn(angle - knot.dir), scale: round3((base * lt) / lf) };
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

/** An unlocked drag's corner side scale always moves in whole steps of this size. */
export const SCALE_STEP = 0.05;

/** Snap the result of `dragCornerHandle`: turn to the nearest multiple of the angle step (in (-180, 180]), scale to the nearest multiple of the scale step, never below one step. A refused drag passes through unchanged. */
export function snapCornerDrag(drag: CornerDrag, steps: { angleStep: number; scaleStep: number }): CornerDrag {
  if (!drag.ok) return drag;
  for (const step of [steps.angleStep, steps.scaleStep]) {
    const bad = badStep(step);
    if (bad && !bad.ok) return bad;
  }
  return { ok: true, turn: halfTurn(nearest(drag.turn, steps.angleStep)), scale: Math.max(round3(steps.scaleStep), round3(nearest(drag.scale, steps.scaleStep))) };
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
