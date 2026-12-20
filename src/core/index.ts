// Public entry to the pure core: strings in, data out.
import type { Diagnostic, Merged } from "./contracts.ts";
import { type Project, type SourceFile, load } from "./project.ts";
import { merge } from "./merge.ts";
import { type Resolved, resolve } from "./resolve.ts";

export { load, format, type Project, type SourceFile, type Doc } from "./project.ts";
export { merge } from "./merge.ts";
export { resolve, type Resolved } from "./resolve.ts";
export { explain } from "./explain.ts";

/** Merge and evaluate one glyph in one master. */
export function resolveGlyph(p: Project, font: string, glyph: string, master: string):
  { merged?: Merged; values?: Resolved; diagnostics: Diagnostic[] } {
  const m = merge(p, font, glyph, master);
  if (!m.merged) return { diagnostics: m.diagnostics };
  const upm = p.index.get(`Font/${font}`)!.spec.upm as number;
  const r = resolve(p, m.merged, upm);
  return { merged: m.merged, values: r.values, diagnostics: [...m.diagnostics, ...r.diagnostics] };
}
