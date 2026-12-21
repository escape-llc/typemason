// Merge (SPEC section 3): flatten the layer stack into one expression per name. Nothing is evaluated.
import type { Node } from "./expr.ts";
import type { Diagnostic, Expr, Merged } from "./contracts.ts";
import { type Doc, ParseFailure, error, nowhere, src, toExpr } from "./project.ts";
import { type Bound, assertBound, findIn } from "./bound.ts";

export type Find = (kind: string, name: string) => Doc | undefined;

export function matches(sel: any, g: Doc): boolean {
  const l = g.metadata.labels ?? {};
  return (!sel.matchNames || sel.matchNames.includes(g.metadata.name)) &&
    Object.entries(sel.matchLabels ?? {}).every(([k, v]) => l[k] === v) &&
    (sel.matchExpressions ?? []).every((e: any) =>
      e.operator === "In" ? e.values.includes(l[e.key]) : e.operator === "NotIn" ? !e.values.includes(l[e.key])
      : e.operator === "Exists" ? e.key in l : !(e.key in l));
}

const usesPrev = (n: Node): boolean =>
  n.type === "ref" ? n.path === "prev" : n.type === "neg" ? usesPrev(n.arg)
  : n.type === "bin" ? usesPrev(n.left) || usesPrev(n.right) : n.type === "call" ? n.args.some(usesPrev) : false;
const substitute = (n: Node, by: Node): Node =>
  n.type === "ref" ? (n.path === "prev" ? by : n) : n.type === "neg" ? { ...n, arg: substitute(n.arg, by) }
  : n.type === "bin" ? { ...n, left: substitute(n.left, by), right: substitute(n.right, by) }
  : n.type === "call" ? { ...n, args: n.args.map((a) => substitute(a, by)) } : n;

/**
 * Every layer that set each name, lowest first, with `prev` still in place. Merged holds the layers
 * folded into one expression; bind types each layer on its own from these.
 */
export interface Chains {
  tokens: Record<string, Expr[]>;
  params: Record<string, Expr[]>;
  sides: Record<string, Expr[]>;
  /** filter name, then param name */
  filters: Record<string, Record<string, Expr[]>>;
  /** `table.name` of a value whose layers could not be read; nothing is said about it twice. */
  broken: Set<string>;
}
export interface MergeResult {
  merged: Merged; chains: Chains; glyph: Doc; structure: Doc; master: any;
  /** role -> where the swap was written */
  swaps: Record<string, { doc: Doc; path: string }>;
}

type Table = Record<string, Expr>;
/** Put `value` on top of whatever `map[key]` holds. `prev` becomes the value underneath, in parentheses. */
function layer(map: Table, chain: Record<string, Expr[]>, broken: Set<string>, tag: string, key: string, value: unknown, at: Doc, path: string, out: Diagnostic[]) {
  try {
    const e = toExpr(value, at, path);
    const below = map[key];
    if (below) e.source.below = below.source;
    const original = e.node;
    if (usesPrev(original)) {
      e.source.usesPrev = true;
      if (!below) {
        out.push(error(e.source, `uses prev, but nothing earlier sets "${key}". Expected a layer below this one to give it a value`));
        broken.add(`${tag}.${key}`);
        return;
      }
      e.node = substitute(original, below.node);
    }
    map[key] = e;
    (chain[key] ??= []).push({ node: original, source: { ...e.source } });
  } catch (x) {
    if (x instanceof ParseFailure) { out.push(x.diagnostic); broken.add(`${tag}.${key}`); } else throw x;
  }
}

/** Merge one glyph in one master. Problems go to `out`; the result exists unless the glyph or master does not. */
export function mergeCore(find: Find, font: Doc, glyphName: string, masterName: string, out: Diagnostic[]): MergeResult | undefined {
  const masterIndex = font.spec.masters.findIndex((m: any) => m.name === masterName);
  const master = font.spec.masters[masterIndex];
  if (!master) { out.push(error(src(font, "spec.masters"), `has no master "${masterName}". Expected one of: ${font.spec.masters.map((m: any) => m.name).join(", ")}`)); return undefined; }
  const glyph = find("Glyph", glyphName);
  if (!glyph) { out.push(error(src(font, "spec.glyphs"), `refers to missing Glyph/${glyphName}`)); return undefined; }

  const stack: Doc[] = [];
  const names: [string, string][] = [
    ...font.spec.layers.map((n: string, i: number): [string, string] => [n, `spec.layers[${i}]`]),
    ...master.layers.map((n: string, i: number): [string, string] => [n, `spec.masters[${masterIndex}].layers[${i}]`]),
  ];
  for (const [n, path] of names) {
    const f = find("Flavor", n);
    if (f) stack.push(f); else out.push(error(src(font, path), `refers to missing Flavor/${n}`));
  }
  const rules = (byName: boolean) => stack.flatMap((f) =>
    (f.spec.rules ?? []).map((r: any, i: number) => ({ f, r, i }))
      .filter(({ r }: any) => !!r.selector.matchNames === byName && matches(r.selector, glyph)));
  const labelRules = rules(false), nameRules = rules(true);

  // useGlyph: the last matching rule wins; the original keeps its name and labels.
  let structure = glyph;
  for (const { f, r, i } of [...labelRules, ...nameRules]) if (r.useGlyph) {
    const other = find("Glyph", r.useGlyph);
    if (other) structure = other;
    else out.push(error(src(f, `spec.rules[${i}].useGlyph`), `refers to missing Glyph/${r.useGlyph}`));
  }

  const m: Merged = { glyph: glyphName, structure: structure.metadata.name, master: masterName, tokens: {}, params: {}, sides: {}, parts: {}, filters: [] };
  const chains: Chains = { tokens: {}, params: {}, sides: {}, filters: {}, broken: new Set() };
  const swaps: MergeResult["swaps"] = {};
  const tok = (k: string, v: unknown, d: Doc, path: string) => layer(m.tokens, chains.tokens, chains.broken, "tokens", k, v, d, path, out);
  const par = (k: string, v: unknown, d: Doc, path: string) => layer(m.params, chains.params, chains.broken, "params", k, v, d, path, out);
  const sid = (k: string, v: unknown, d: Doc, path: string) => layer(m.sides, chains.sides, chains.broken, "sides", k, v, d, path, out);
  for (const [k, v] of Object.entries(structure.spec.params ?? {})) par(k, v, structure, `spec.params.${k}`);

  // Pass 1: values that apply to the whole font.
  for (const f of stack) {
    for (const [k, v] of Object.entries(f.spec.tokens ?? {})) tok(k, v, f, `spec.tokens.${k}`);
    for (const [k, v] of Object.entries(f.spec.sides ?? {})) sid(k, v, f, `spec.sides.${k}`);
    for (const [role, part] of Object.entries<string>(f.spec.parts ?? {})) { m.parts[role] = part; swaps[role] = { doc: f, path: `spec.parts.${role}` }; }
    for (const [i, x] of (f.spec.filters ?? []).entries()) mergeFilter(find, m, chains, f, x, i, out);
  }
  // Passes 2 and 3: rules chosen by label, then rules chosen by name.
  for (const { f, r, i } of [...labelRules, ...nameRules]) {
    for (const [k, v] of Object.entries(r.tokens ?? {})) tok(k, v, f, `spec.rules[${i}].tokens.${k}`);
    for (const [k, v] of Object.entries(r.params ?? {})) {
      if (k in (structure.spec.params ?? {})) par(k, v, f, `spec.rules[${i}].params.${k}`);
      else out.push(error(src(f, `spec.rules[${i}].params.${k}`), `rules[${i}] sets "${k}", which Glyph/${structure.metadata.name} does not expose. Expected one of: ${Object.keys(structure.spec.params ?? {}).join(", ") || "(no params)"}`));
    }
  }
  return { merged: m, chains, glyph, structure, master, swaps };
}

function mergeFilter(find: Find, m: Merged, chains: Chains, f: Doc, x: any, i: number, out: Diagnostic[]) {
  const path = `spec.filters[${i}]`;
  let entry = m.filters.find((e) => e.name === x.name);
  if (x.use) {
    if (entry) { out.push(error(src(f, path), `adds filter "${x.name}" a second time; later layers may only adjust it`)); return; }
    entry = { name: x.name, use: x.use, with: {} };
    m.filters.push(entry);
  } else if (!entry) { out.push(error(src(f, path), `adjusts filter "${x.name}", which no earlier layer adds`)); return; }
  const def = find("Filter", entry.use);
  const chain = (chains.filters[x.name] ??= {});
  for (const [k, v] of Object.entries(x.with ?? {})) {
    if (!x.use && def && !def.spec.params?.[k])
      out.push(error(src(f, `${path}.with.${k}`), `sets "${k}" on filter "${x.name}", which has no such param. Expected one of: ${Object.keys(def.spec.params ?? {}).join(", ")}`));
    if (!entry.with[k] && def?.spec.params?.[k]?.default !== undefined && String(v).includes("prev"))
      layer(entry.with, chain, chains.broken, `filters.${x.name}`, k, def.spec.params[k].default, def, `spec.params.${k}.default`, out);
    layer(entry.with, chain, chains.broken, `filters.${x.name}`, k, v, f, `${path}.with.${k}`, out);
  }
}

/** Merge one glyph in one master of the Font a Bound was made for. */
export function merge(bound: unknown, glyphName: string, masterName: string): { merged?: Merged; diagnostics: Diagnostic[] } {
  const b: Bound = assertBound(bound);
  const out: Diagnostic[] = [];
  const font = findIn(b)("Font", b.font);
  if (!font) return { diagnostics: [nowhere(`Font/${b.font}`, "the Bound has no Font")] };
  const r = mergeCore(findIn(b), font, glyphName, masterName, out);
  return { merged: r && !out.some((d) => d.severity === "error") ? r.merged : undefined, diagnostics: out };
}
