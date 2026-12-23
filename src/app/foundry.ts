// Loads the bundled sample foundry through the pure core. Strings in, data out; no file access beyond Vite's build-time glob.
import { parse } from "yaml";
import { bindAll, format, listCodepoints, load, type CodepointEntry, type Diagnostic, type SourceFile } from "@core/index.ts";
import schemaText from "../../schema/typemason.v1alpha1.schema.yaml?raw";

const raw = import.meta.glob("../../foundry/**/*.yaml", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Paths relative to the foundry folder (`parts/ends.yaml`), sorted so the output is deterministic. */
export function foundryFiles(): SourceFile[] {
  return Object.entries(raw)
    .map(([key, text]) => ({ path: key.slice(key.indexOf("/foundry/") + "/foundry/".length), text }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export interface Summary { counts: Record<string, number>; diagnostics: string[]; errors: number }

export interface Loaded { counts: Record<string, number>; diagnostics: Diagnostic[]; fonts: string[]; codepoints: Record<string, CodepointEntry[]> }

/** Like `summarize`, but keeps the raw (de-duplicated) diagnostics for the Diagnostics view. */
export function loadFoundry(files: SourceFile[]): Loaded {
  const loaded = load(files, parse(schemaText));
  const bound = bindAll(loaded.project);
  const seen = new Set<string>();
  const diagnostics: Diagnostic[] = [...loaded.diagnostics, ...bound.diagnostics].filter((d) => { const k = format(d); return !seen.has(k) && !!seen.add(k); });
  const counts: Record<string, number> = { Part: 0, Filter: 0, Glyph: 0, Flavor: 0, Font: 0 };
  for (const d of loaded.project.docs) counts[d.kind] = (counts[d.kind] ?? 0) + 1;
  const fonts = bound.results.map((r) => r.font).sort();
  const codepoints: Record<string, CodepointEntry[]> = {};
  for (const f of fonts) { const b = bound.results.find((r) => r.font === f)?.bound; codepoints[f] = b ? listCodepoints(b, f) : []; }
  return { counts, diagnostics, fonts, codepoints };
}

export function summarize(files: SourceFile[]): Summary {
  const loaded = load(files, parse(schemaText));
  const bound = bindAll(loaded.project);
  const seen = new Set<string>();
  const all: Diagnostic[] = [...loaded.diagnostics, ...bound.diagnostics].filter((d) => { const k = format(d); return !seen.has(k) && !!seen.add(k); });
  const counts: Record<string, number> = { Part: 0, Filter: 0, Glyph: 0, Flavor: 0, Font: 0 };
  for (const d of loaded.project.docs) counts[d.kind] = (counts[d.kind] ?? 0) + 1;
  return { counts, diagnostics: all.map(format), errors: all.filter((d) => d.severity === "error").length };
}

