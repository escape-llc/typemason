// Merge (SPEC section 3): flatten the layer stack into one expression per name. Nothing is evaluated.
import type { Node } from "./expr.ts";
import type { Diagnostic, Expr, Merged } from "./contracts.ts";
import { type Doc, type Project, ParseFailure, docId, error, src, toExpr } from "./project.ts";

const find = (p: Project, kind: string, name: string) => p.index.get(`${kind}/${name}`);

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

/** Put `value` on top of whatever `map[key]` holds. `prev` becomes the value underneath, in parentheses. */
function layer(map: Record<string, Expr>, key: string, value: unknown, at: Doc, path: string, out: Diagnostic[]) {
  try {
    const e = toExpr(value, src(at, path));
    const below = map[key];
    if (below) e.source.below = below.source;
    if (usesPrev(e.node)) {
      e.source.usesPrev = true;
      if (!below) { out.push(error(e.source, `uses prev, but nothing earlier sets "${key}". Expected a layer below this one to give it a value`)); return; }
      e.node = substitute(e.node, below.node);
    }
    map[key] = e;
  } catch (x) { if (x instanceof ParseFailure) out.push(x.diagnostic); else throw x; }
}

export function merge(p: Project, fontName: string, glyphName: string, masterName: string): { merged?: Merged; diagnostics: Diagnostic[] } {
  const out: Diagnostic[] = [];
  const at = { file: "", path: `Font/${fontName}`, text: "" };
  const font = find(p, "Font", fontName);
  if (!font) return { diagnostics: [error(at, `no such Font. Expected one of: ${p.docs.filter((d) => d.kind === "Font").map((d) => d.metadata.name).join(", ") || "(none loaded)"}`)] };
  const master = font.spec.masters.find((m: any) => m.name === masterName);
  if (!master) return { diagnostics: [error(src(font, "spec.masters"), `has no master "${masterName}". Expected one of: ${font.spec.masters.map((m: any) => m.name).join(", ")}`)] };
  const glyph = find(p, "Glyph", glyphName);
  if (!glyph) return { diagnostics: [error(src(font, "spec.glyphs"), `refers to missing Glyph/${glyphName}`)] };

  const stack: Doc[] = [];
  for (const n of [...font.spec.layers, ...master.layers]) {
    const f = find(p, "Flavor", n);
    if (f) stack.push(f); else out.push(error(src(font, "spec.layers"), `refers to missing Flavor/${n}`));
  }
  const rules = (byName: boolean) => stack.flatMap((f) =>
    (f.spec.rules ?? []).map((r: any, i: number) => ({ f, r, i }))
      .filter(({ r }: any) => !!r.selector.matchNames === byName && matches(r.selector, glyph)));
  const labelRules = rules(false), nameRules = rules(true);

  // useGlyph: the last matching rule wins; the original keeps its name and labels.
  let structure = glyph;
  for (const { f, r, i } of [...labelRules, ...nameRules]) if (r.useGlyph) {
    const other = find(p, "Glyph", r.useGlyph);
    if (other) structure = other;
    else out.push(error(src(f, `spec.rules[${i}].useGlyph`), `refers to missing Glyph/${r.useGlyph}`));
  }

  const m: Merged = { glyph: glyphName, structure: structure.metadata.name, master: masterName, tokens: {}, params: {}, sides: {}, parts: {}, filters: [] };
  for (const [k, v] of Object.entries(structure.spec.params ?? {})) layer(m.params, k, v, structure, `spec.params.${k}`, out);

  // Pass 1: values that apply to the whole font.
  for (const f of stack) {
    for (const [k, v] of Object.entries(f.spec.tokens ?? {})) layer(m.tokens, k, v, f, `spec.tokens.${k}`, out);
    for (const [k, v] of Object.entries(f.spec.sides ?? {})) layer(m.sides, k, v, f, `spec.sides.${k}`, out);
    for (const [role, part] of Object.entries<string>(f.spec.parts ?? {})) m.parts[role] = part;
    for (const [i, x] of (f.spec.filters ?? []).entries()) mergeFilter(p, m, f, x, i, out);
  }
  // Passes 2 and 3: rules chosen by label, then rules chosen by name.
  for (const { f, r, i } of [...labelRules, ...nameRules]) {
    for (const [k, v] of Object.entries(r.tokens ?? {})) layer(m.tokens, k, v, f, `spec.rules[${i}].tokens.${k}`, out);
    for (const [k, v] of Object.entries(r.params ?? {}))
      if (k in (structure.spec.params ?? {})) layer(m.params, k, v, f, `spec.rules[${i}].params.${k}`, out);
  }
  return { merged: out.some((d) => d.severity === "error") ? undefined : m, diagnostics: out };
}

function mergeFilter(p: Project, m: Merged, f: Doc, x: any, i: number, out: Diagnostic[]) {
  const path = `spec.filters[${i}]`;
  let entry = m.filters.find((e) => e.name === x.name);
  if (x.use) {
    if (entry) { out.push(error(src(f, path), `adds filter "${x.name}" a second time; later layers may only adjust it`)); return; }
    entry = { name: x.name, use: x.use, with: {} };
    m.filters.push(entry);
  } else if (!entry) { out.push(error(src(f, path), `adjusts filter "${x.name}", which no earlier layer adds`)); return; }
  const def = find(p, "Filter", entry.use);
  for (const [k, v] of Object.entries(x.with ?? {})) {
    if (!entry.with[k] && def?.spec.params?.[k]?.default !== undefined && String(v).includes("prev"))
      layer(entry.with, k, def.spec.params[k].default, def, `spec.params.${k}.default`, out);
    layer(entry.with, k, v, f, `${path}.with.${k}`, out);
  }
}
