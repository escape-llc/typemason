// Loads the bundled sample foundry through the pure core. Strings in, data out; no file access beyond Vite's build-time glob.
import { parse } from "yaml";
import { bindAll, format, inspectFont, inspectGlyph, listCodepoints, load, type Bound, type CodepointEntry, type Diagnostic, type Inspected, type SourceFile } from "@core/index.ts";
import schemaText from "../../schema/typemason.v1alpha1.schema.yaml?raw";

const raw = import.meta.glob("../../foundry/**/*.yaml", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** Paths relative to the foundry folder (`parts/ends.yaml`), sorted so the output is deterministic. */
export function foundryFiles(): SourceFile[] {
  return Object.entries(raw)
    .map(([key, text]) => ({ path: key.slice(key.indexOf("/foundry/") + "/foundry/".length), text }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export interface Summary { counts: Record<string, number>; diagnostics: string[]; errors: number }

export interface Loaded {
  counts: Record<string, number>; diagnostics: Diagnostic[]; fonts: string[]; codepoints: Record<string, CodepointEntry[]>;
  /** Each Font's master names, in the Font's order. */
  masters: Record<string, string[]>;
  /** The numbers an editor draws for one glyph in one master; null for an unknown Font. */
  inspect(font: string, glyph: string, master: string): Inspected | null;
}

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
  const bounds: Record<string, Bound> = {};
  const masters: Record<string, string[]> = {};
  for (const f of fonts) {
    const b = bound.results.find((r) => r.font === f)?.bound;
    codepoints[f] = b ? listCodepoints(b, f) : [];
    if (b) { bounds[f] = b; masters[f] = inspectFont(b, f).glyphs[0]?.masters.map((m) => m.master) ?? []; } else masters[f] = [];
  }
  const inspect = (font: string, glyph: string, master: string): Inspected | null => (bounds[font] ? inspectGlyph(bounds[font], glyph, master) : null);
  return { counts, diagnostics, fonts, codepoints, masters, inspect };
}

/**
 * What the editor gets for an edited glyph file: the real inspection when the Font binds, else an inspection with no instances
 * whose diagnostics hold the load and bind errors (so a refusal can say why).
 */
export function inspectEdited(loaded: Loaded, font: string, glyph: string, master: string): Inspected {
  const ins = loaded.inspect(font, glyph, master);
  if (ins) return ins;
  const zero = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return { instances: [], trims: [], attaches: [], diagnostics: loaded.diagnostics.filter((d) => d.severity === "error"), bbox: zero, advance: 0, lsb: 0, rsb: 0, anchors: {}, scope: {} };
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


/** The source file that defines a Glyph (by `metadata.name`), or undefined. */
export function glyphSource(files: SourceFile[], glyph: string): SourceFile | undefined {
  return files.find((f) => {
    try { const d = parse(f.text); return d?.kind === "Glyph" && d?.metadata?.name === glyph; } catch { return false; }
  });
}
