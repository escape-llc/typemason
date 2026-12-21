// `explain n width --master bold`: every layer that touched a value, lowest first.
import type { Source } from "./contracts.ts";
import { format } from "./project.ts";
import { type Bound, assertBound } from "./bound.ts";
import { merge } from "./merge.ts";
import { refsOf, resolve } from "./resolve.ts";

export function explain(bound: Bound, glyph: string, name: string, master: string): { text: string; ok: boolean } {
  const b = assertBound(bound);
  const m = merge(b, glyph, master);
  if (!m.merged) return { ok: false, text: m.diagnostics.map(format).join("\n") };
  const r = resolve(b, m.merged);
  const table = m.merged.params[name] ? m.merged.params : m.merged.tokens[name] ? m.merged.tokens : m.merged.sides[name] ? m.merged.sides : null;
  const kind = table === m.merged.params ? "params" : table === m.merged.tokens ? "tokens" : "sides";
  if (!table) {
    const all = [...Object.keys(m.merged.params), ...Object.keys(m.merged.tokens), ...Object.keys(m.merged.sides)];
    return { ok: false, text: `Glyph/${glyph} has no value "${name}" in master ${master}. Expected one of: ${all.join(", ")}` };
  }
  const e = table[name]!;
  const chain: Source[] = [];
  for (let s: Source | undefined = e.source; s; s = s.below) chain.unshift(s);
  const val = r.values?.[kind][name];
  const lines = [`${glyph} ${name}, master ${master}: ${val ? `${+val.v.toFixed(4)} (${val.u === "zero" ? "length or ratio" : val.u})` : "could not be evaluated"}`];
  chain.forEach((s, i) => {
    const top = i === chain.length - 1;
    const at = `${s.span.file}:${s.span.line}:${s.span.col}`;
    lines.push(`  ${i + 1}. ${at}  ${s.doc} ${s.path}: ${s.text}${s.usesPrev ? "" : i > 0 ? "   (replaces everything below)" : ""}${top && chain.length > 1 ? "   <- final" : ""}`);
  });
  const refs = [...new Set(refsOf(e.node))].filter((x) => x !== "upm");
  const shown = refs.map((x) => { const v = r.values && (r.values.params[x] ?? r.values.tokens[x]); return v ? `${x} = ${+v.v.toFixed(4)}` : null; }).filter(Boolean);
  if (shown.length) lines.push(`  after substituting prev, uses: ${shown.join(", ")}`);
  return { ok: !r.diagnostics.length, text: [...lines, ...r.diagnostics.map(format)].join("\n") };
}
