// The check step as a function, shared by tools/check.ts and tools/jobs.ts: schema plus cross-document checks over loaded
// documents. Returns every diagnostic once (errors and warnings) and the loaded project; callers decide what to print or exit with.
import { bindAll, format, load, type Diagnostic, type Project, type SourceFile } from "../src/core/index.ts";
import { readSchema } from "./node-workspace.ts";

export function checkDocuments(docs: SourceFile[]): { project: Project; diagnostics: Diagnostic[] } {
  const loaded = load(docs, readSchema());
  const bound = bindAll(loaded.project);
  const seen = new Set<string>();
  const diagnostics = [...loaded.diagnostics, ...bound.diagnostics].filter((d) => { const k = format(d); return !seen.has(k) && !!seen.add(k); });
  return { project: loaded.project, diagnostics };
}
