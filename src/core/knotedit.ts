import { isMap, isScalar, isSeq, parseDocument, type Node as YNode } from "yaml";
import { resolve, type Defs } from "./expr.ts";
import { parse as parseExpr } from "./expr.parser.js";
import { PARALLEL } from "./expand.ts";

const DEG = Math.PI / 180;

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
      // A missing field counts as its default (turn 0, scale 1): asking for that writes nothing, so no empty side map is ever added (arbiter ruling, #141).
      if (!cur) { if (v !== dflt[f]) adds.push(`${f}: ${fmt(v)}`); continue; }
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

/** Where a node's text ends, looking into the last item of a block map or list (a collection's own range may run past its last line). */
function tailOf(n: unknown): number | null {
  if (isMap(n) && !n.flow) {
    const last = n.items[n.items.length - 1];
    return last ? tailOf(last.value ?? last.key) : rangeOf(n)?.[1] ?? null;
  }
  if (isSeq(n) && !n.flow) {
    const last = n.items[n.items.length - 1];
    return last ? tailOf(last) : rangeOf(n)?.[1] ?? null;
  }
  return rangeOf(n)?.[1] ?? null;
}

const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PLAIN_SAFE = /^[A-Za-z0-9_.][A-Za-z0-9_. +\-*/()^%]*$/;
/** The text as a YAML value: bare when YAML reads it back unchanged in both block and flow position, else double-quoted. */
function yamlText(text: string): string {
  const same = (v: unknown) => v === text || (typeof v === "number" && String(v) === text);
  if (PLAIN_SAFE.test(text)) {
    try {
      const block = parseDocument(`a: ${text}\n`), flow = parseDocument(`{ a: ${text} }\n`);
      if (block.errors.length === 0 && flow.errors.length === 0 && same(block.toJS().a) && same(flow.toJS().a)) return text;
    } catch { /* fall through to quoting */ }
  }
  return JSON.stringify(text);
}

/**
 * Set `with.<param>` of one instance in the Glyph YAML to the expression `text` (trimmed). A text patch: an existing value is replaced in
 * place; a new param is added to the end of a flow `with` or as a new line of a block `with`; an instance with no `with` gets
 * `with: { <param>: <text> }`. Refused (nothing written) when the text is blank or not an expression, the param is not a name or its
 * present value is not a single value, or the glyph or instance is not there. The same text again returns the source unchanged.
 */
export function planParamEdit(source: string, glyph: string, instance: string, param: string, rawText: string): KnotEdit {
  const text = rawText.trim();
  const label = `Glyph ${glyph}, instance ${instance}, param ${param} (${text})`;
  const fail = (...errors: string[]): KnotEdit => ({ ok: false, errors });
  const doc = parseDocument(source);
  if (doc.errors.length > 0) return fail(`Glyph ${glyph}: the source is not valid YAML: ${doc.errors[0]!.message}`);
  const name = get(get(doc.contents, "metadata"), "name");
  if (!isScalar(name) || name.value !== glyph) return fail(`Glyph ${glyph}: not found in this document (it holds ${isScalar(name) ? String(name.value) : "no Glyph"})`);
  const use = get(get(doc.contents, "spec"), "use");
  const inst = isSeq(use) ? use.items.find((i) => isMap(i) && i.get("id") === instance) : undefined;
  if (!inst || !isMap(inst)) return fail(`${label}: no instance "${instance}" in use`);
  if (!IDENT.test(param)) return fail(`${label}: "${param}" is not a param name; expected a name of letters, digits and _, not starting with a digit`);
  if (text === "") return fail(`${label}: the text is empty; expected an expression such as stem or 0.5 * x_height`);
  try { parseExpr(text); } catch (x) { return fail(`${label}: not an expression: ${x instanceof Error ? x.message : String(x)}`); }
  const value = yamlText(text);

  const wnode = get(inst, "with");
  let at: number, end: number, out: string;
  if (!wnode || (isScalar(wnode) && wnode.value === null)) {
    // No `with`: add one after the last pair of the instance.
    const last = inst.items[inst.items.length - 1];
    const stop = last ? tailOf(last.value ?? last.key) : null;
    if (stop === null) return fail(`${label}: the instance has no position in the source`);
    if (inst.flow) { at = end = stop; out = `, with: { ${param}: ${value} }`; }
    else {
      const k = rangeOf(inst.items[0]!.key)?.[0] ?? 0;
      const indent = " ".repeat(k - (source.lastIndexOf("\n", k - 1) + 1));
      const eol = source.indexOf("\n", stop);
      at = end = eol < 0 || eol < stop ? source.length : eol;
      out = `\n${indent}with: { ${param}: ${value} }`;
    }
  } else if (!isMap(wnode)) {
    return fail(`${label}: "with" is not a map of params`);
  } else {
    const pair = wnode.items.find((p) => isScalar(p.key) && String(p.key.value) === param);
    if (pair) {
      const v = pair.value;
      if (!isScalar(v) || v.value === null) return fail(`${label}: the present value of ${param} is not a single value, so it is not edited here. Edit it in the YAML.`);
      if (String(v.value).trim() === text) return { ok: true, source };
      const r = rangeOf(v);
      if (!r) return fail(`${label}: ${param} has no position in the source`);
      at = r[0]; end = r[1]; out = value;
    } else {
      const last = wnode.items[wnode.items.length - 1];
      const stop = last ? tailOf(last.value ?? last.key) : null;
      if (stop === null) return fail(`${label}: "with" has no position in the source`);
      if (wnode.flow) { at = end = stop; out = `, ${param}: ${value}`; }
      else {
        const k = rangeOf(wnode.items[0]!.key)?.[0] ?? 0;
        const indent = " ".repeat(k - (source.lastIndexOf("\n", k - 1) + 1));
        const eol = source.indexOf("\n", stop);
        at = end = eol < 0 ? source.length : eol;
        out = `\n${indent}${param}: ${value}`;
      }
    }
  }
  return { ok: true, source: source.slice(0, at) + out + source.slice(end) };
}

type YPair = { key: unknown; value: unknown };
const pairStart = (p: YPair) => rangeOf(p.key)?.[0] ?? null;
const pairEnd = (p: YPair) => tailOf(p.value ?? p.key);

/**
 * Remove item `i` of a map from the source text, as a text patch. A flow map loses the item and one separating comma with its spacing.
 * A block map loses the item's own lines. Returns the new source, or null when a position is missing.
 */
function removeItem(source: string, map: { flow?: boolean | null; items: YPair[] }, i: number): string | null {
  const item = map.items[i]!;
  const start = pairStart(item), end = pairEnd(item);
  if (start === null || end === null) return null;
  const only = map.items.length === 1;
  if (map.flow) {
    if (only) return source.slice(0, start) + source.slice(end);
    if (i > 0) { const from = pairEnd(map.items[i - 1]!); return from === null ? null : source.slice(0, from) + source.slice(end); }
    const next = pairStart(map.items[i + 1]!);
    return next === null ? null : source.slice(0, start) + source.slice(next);
  }
  const lineStart = source.lastIndexOf("\n", start - 1) + 1;
  if (source.slice(lineStart, start).trim() !== "") {
    // The first key shares its line with a "- " marker: take it up to the next key instead.
    const next = i + 1 < map.items.length ? pairStart(map.items[i + 1]!) : null;
    return next === null ? null : source.slice(0, start) + source.slice(next);
  }
  const eol = source.indexOf("\n", end);
  if (eol < 0) return source.slice(0, Math.max(0, lineStart - 1)) + source.slice(source.length);
  return source.slice(0, lineStart) + source.slice(eol + 1);
}

/**
 * Take `with.<param>` of one instance out of the Glyph YAML, so the part's default applies. A text patch, the reverse of
 * `planParamEdit`: a flow `with` loses the entry and one comma, a block `with` loses the entry's lines, and when the last entry goes
 * the whole `with` key goes. A param that is not set returns the source unchanged. Refused (nothing written) when the param is not
 * a name or its present value is not a single value, or the glyph or instance is not there.
 */
export function planParamRemove(source: string, glyph: string, instance: string, param: string): KnotEdit {
  const label = `Glyph ${glyph}, instance ${instance}, param ${param}`;
  const fail = (...errors: string[]): KnotEdit => ({ ok: false, errors });
  const doc = parseDocument(source);
  if (doc.errors.length > 0) return fail(`Glyph ${glyph}: the source is not valid YAML: ${doc.errors[0]!.message}`);
  const name = get(get(doc.contents, "metadata"), "name");
  if (!isScalar(name) || name.value !== glyph) return fail(`Glyph ${glyph}: not found in this document (it holds ${isScalar(name) ? String(name.value) : "no Glyph"})`);
  const use = get(get(doc.contents, "spec"), "use");
  const inst = isSeq(use) ? use.items.find((i) => isMap(i) && i.get("id") === instance) : undefined;
  if (!inst || !isMap(inst)) return fail(`${label}: no instance "${instance}" in use`);
  if (!IDENT.test(param)) return fail(`${label}: "${param}" is not a param name; expected a name of letters, digits and _, not starting with a digit`);
  const wnode = get(inst, "with");
  if (!wnode || (isScalar(wnode) && wnode.value === null)) return { ok: true, source };
  if (!isMap(wnode)) return fail(`${label}: "with" is not a map of params`);
  const at = wnode.items.findIndex((p) => isScalar(p.key) && String(p.key.value) === param);
  if (at < 0) return { ok: true, source };
  const v = wnode.items[at]!.value;
  if (!isScalar(v) || v.value === null) return fail(`${label}: the present value of ${param} is not a single value, so it is not edited here. Edit it in the YAML.`);
  let out: string | null;
  if (wnode.items.length > 1) out = removeItem(source, wnode as never, at);
  else out = removeItem(source, inst as never, inst.items.findIndex((p) => p.value === wnode));
  if (out === null) return fail(`${label}: the entry has no position in the source`);
  return { ok: true, source: out };
}

/** An angle reduced into (-180, 180], 3 decimals, never -0. */
const halfTurn = (d: number) => {
  let r = ((d % 360) + 360) % 360;
  if (r > 180) r -= 360;
  r = round3(r);
  return r <= -180 ? 180 : r + 0;
};

/** The knot a drag needs: where it is, its dir, its own tension (if any) and the corner sides as placed (only the fields given). */
export interface DragKnot {
  at: readonly [number, number]; dir: number; tension?: number;
  in?: { turn?: number; scale?: number }; out?: { turn?: number; scale?: number };
}
/** The stroke a drag happens in: its knots, whether it closes, and the stroke's own tension (S). */
export interface DragStroke { closed: boolean; tension: number; knots: readonly DragKnot[] }

type Found = { ok: true; side: "in" | "out"; angle: number; L: number; d: number; len: number | null; K: DragKnot; S: number }
  | { ok: false; error: string };

/**
 * What both drags need (SPEC section 6, inverted): the dropped handle length L, the segment length d, and `len`, the distance
 * from the dragged knot to where the two tangents meet (null in the fallback: parallel, or the meeting is not ahead of both knots).
 */
function findSegment(stroke: DragStroke, index: number, side: "in" | "out", to: readonly [number, number]): Found {
  const n = stroke.knots.length;
  const K = Number.isInteger(index) && index >= 0 && index < n ? stroke.knots[index] : undefined;
  if (!K) return { ok: false, error: `There is no knot ${String(index)}: expected an index from 0 to ${n - 1}.` };
  const other = side === "out" ? (index + 1 < n ? index + 1 : stroke.closed ? 0 : -1) : (index > 0 ? index - 1 : stroke.closed ? n - 1 : -1);
  if (other < 0) return { ok: false, error: `Knot ${index} has no ${side} side: the ${side === "in" ? "first" : "last"} knot of an open stroke has no segment on that side.` };
  if (!Number.isFinite(to[0]) || !Number.isFinite(to[1])) return { ok: false, error: "The handle was dropped at a point that is not a finite position." };
  const dx = to[0] - K.at[0], dy = to[1] - K.at[1];
  const L = Math.hypot(dx, dy);
  if (L === 0) return { ok: false, error: "The handle was dropped on its knot, so it has no direction." };
  const O = stroke.knots[other]!;
  const d = Math.hypot(O.at[0] - K.at[0], O.at[1] - K.at[1]);
  if (d === 0) return { ok: false, error: `Knots ${index} and ${other} are on the same point, so the segment has no length and the handle has no length to set.` };
  const angle = (Math.atan2(side === "out" ? dy : -dy, side === "out" ? dx : -dx) * 180) / Math.PI;
  const u = (deg: number): [number, number] => [Math.cos(deg * DEG), Math.sin(deg * DEG)];
  const cross = (a: readonly [number, number], b: readonly [number, number]) => a[0] * b[1] - a[1] * b[0];
  // P -> Q is the segment in travel order. The dragged knot is P for `out` and Q for `in`.
  const P = side === "out" ? K : O, Q = side === "out" ? O : K;
  const tP = u(side === "out" ? angle : P.dir + (P.out?.turn ?? 0)), tQ = u(side === "out" ? Q.dir + (Q.in?.turn ?? 0) : angle);
  const den = cross(tP, tQ);
  let len: number | null = null;
  if (Math.abs(den) >= PARALLEL) {
    const pq: [number, number] = [Q.at[0] - P.at[0], Q.at[1] - P.at[1]];
    const t = cross(pq, tQ) / den, s = cross(tP, pq) / den;
    // A distance within rounding of 0 is "the lines meet at the knot": the fallback, as the hand derivation says (and no huge tension).
    if (t > 1e-9 && s > 1e-9) len = side === "out" ? t : s;
  }
  return { ok: true, side, angle, L, d, len, K, S: stroke.tension };
}

const FALLBACK_S = (S: number) => `The segment's tangents are parallel or do not meet ahead of both knots, so its handle follows d/3 scaled by tension / the stroke's tension; the stroke's tension is ${S}, so expected a stroke tension above 0.`;

/**
 * Where a dragged handle leaves the knot: its new `dir` and the `tension` that makes the handle as long as it was dropped (SPEC
 * section 6, inverted). A handle is at most the segment length d: past it, the smallest tension that reaches d, with `capped`.
 */
export function dragHandle(stroke: DragStroke, index: number, side: "in" | "out", to: readonly [number, number]):
  { ok: true; dir: number; tension: number; capped: boolean } | { ok: false; error: string } {
  const f = findSegment(stroke, index, side, to);
  if (!f.ok) return f;
  const c = f.K[side]?.scale ?? 1;
  if (c === 0) return { ok: false, error: `The ${side} side's scale is 0, so no tension changes the handle. Expected a scale above 0; edit it in the YAML.` };
  if (f.len === null && !(f.S > 0)) return { ok: false, error: FALLBACK_S(f.S) };
  const capped = f.L >= f.d;
  const reach = Math.min(f.L, f.d);
  const tension = f.len !== null ? reach / (c * f.len) : (reach * f.S) / (c * (f.d / 3));
  // A corner side's handle points along dir + turn, so the knot's dir is the handle angle minus the dragged side's turn.
  return { ok: true, dir: normDir(f.angle - (f.K[side]?.turn ?? 0)), tension: round3(tension), capped };
}

/** Where an unlocked drag leaves the handle: the dragged side's new `turn` (in (-180, 180]) and `scale`. */
export type CornerDrag = { ok: true; turn: number; scale: number; capped: boolean } | { ok: false; error: string };

/**
 * Drag a handle with the tangents unlocked: the knot's `dir` and `tension` stay, the dragged side's `turn` follows the handle's
 * angle and its `scale` makes the handle as long as it was dropped (capped at the segment length d, with `capped`).
 */
export function dragCornerHandle(stroke: DragStroke, index: number, side: "in" | "out", to: readonly [number, number]): CornerDrag {
  const f = findSegment(stroke, index, side, to);
  if (!f.ok) return f;
  const T = f.K.tension ?? stroke.tension;
  if (T === 0) return { ok: false, error: "The knot's tension is 0, so no scale changes the handle. Expected a tension above 0; edit it in the YAML." };
  if (f.len === null && !(f.S > 0)) return { ok: false, error: FALLBACK_S(f.S) };
  const capped = f.L >= f.d;
  const reach = Math.min(f.L, f.d);
  const scale = f.len !== null ? reach / (T * f.len) : (reach * f.S) / (T * (f.d / 3));
  return { ok: true, turn: halfTurn(f.angle - f.K.dir), scale: round3(scale), capped };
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
/** Smallest whole step at or above v (v is rounded to 3 decimals first, so an exact multiple stays). */
const ceilStep = (v: number, step: number) => Math.ceil(Number((round3(v) / step).toFixed(6))) * step;

/** Snap a direction to the nearest multiple of `step` degrees, in [0,360) (360 becomes 0), at 3 decimals. */
export function snapDir(dir: number, step: number): Snapped {
  const bad = badStep(step);
  if (bad) return bad;
  return { ok: true, value: normDir(nearest(normDir(dir), step)) };
}

/** Snap a tension to the nearest multiple of `step`, at 3 decimals. Never below one step: a tension of 0 could not be dragged again. */
export function snapTension(tension: number, step: number, capped = false): Snapped {
  const bad = badStep(step);
  if (bad) return bad;
  return { ok: true, value: Math.max(round3(step), round3(capped ? ceilStep(tension, step) : nearest(tension, step))) };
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
  const scale = snapTension(drag.scale, steps.scaleStep, drag.capped);
  if (!scale.ok) return scale;
  return { ok: true, turn: halfTurn(nearest(drag.turn, steps.angleStep)), scale: scale.value, capped: drag.capped };
}

/** Snap the result of `dragHandle`. A refused drag passes through unchanged. */
export function snapHandleDrag(drag: ReturnType<typeof dragHandle>, steps: { angleStep: number; tensionStep: number }): ReturnType<typeof dragHandle> {
  if (!drag.ok) return drag;
  const d = snapDir(drag.dir, steps.angleStep);
  if (!d.ok) return d;
  const t = snapTension(drag.tension, steps.tensionStep, drag.capped);
  if (!t.ok) return t;
  return { ok: true, dir: d.value, tension: t.value, capped: drag.capped };
}
