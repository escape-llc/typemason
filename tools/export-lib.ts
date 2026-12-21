// The export step as a function, shared by tools/export.ts and tools/compile.ts. Reads the workspace, builds and exports
// each Font and writes the files through the workspace. Returns problems instead of exiting; the callers decide the exit code.
import { bindAll, buildFont, exportFont, format, load, type Diagnostic, type OutFile } from "../src/core/index.ts";
import { NodeWorkspace, readDocumentsOrExit, readSchema } from "./node-workspace.ts";

export interface ExportResult { problems: string[]; written: { font: string; dir: string; files: number }[] }

export async function exportFonts(ws: NodeWorkspace, onlyFont?: string): Promise<ExportResult> {
  const loaded = load(await readDocumentsOrExit(ws), readSchema());
  const bound = bindAll(loaded.project);
  const problems: string[] = [];
  const note = (ds: Diagnostic[]) => { for (const d of ds) if (d.severity === "error") problems.push(format(d)); };
  note([...loaded.diagnostics, ...bound.diagnostics]);

  let fonts = bound.results.filter((r) => r.bound);
  if (onlyFont !== undefined) {
    fonts = fonts.filter((r) => r.font === onlyFont);
    if (fonts.length === 0) problems.push(`--font ${onlyFont}: no such Font in the foundry (have: ${bound.results.map((r) => r.font).join(", ")})`);
  }
  const out: { font: string; dir: string; files: OutFile[] }[] = [];
  if (problems.length === 0) {
    for (const { font, bound: b } of fonts) {
      if (!b) continue;
      const bf = buildFont(b);
      note(bf.diagnostics);
      if (!bf.built) continue;
      const ex = exportFont(b, bf.built);
      note(ex.diagnostics);
      out.push({ font, dir: `${ws.layout.buildDir}/${font}`, files: ex.files });
    }
  }
  const unique = [...new Set(problems)];
  if (unique.length) return { problems: unique, written: [] };
  try {
    for (const o of out) for (const f of o.files) await ws.write(`${o.dir}/${f.path}`, f.text);
  } catch (e) { return { problems: [(e as Error).message], written: [] }; }
  return { problems: [], written: out.map((o) => ({ font: o.font, dir: o.dir, files: o.files.length })) };
}
