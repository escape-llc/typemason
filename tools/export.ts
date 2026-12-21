// Writes the UFO 3 masters and the designspace of each Font: <build>/<font>/ufo/<master>.ufo/... and <build>/<font>/<font>.designspace.
// All the work is in the core (buildFont, exportFont); this only reads the workspace and writes the files through it.
// Usage: tsx tools/export.ts [root] [--font <name>]. `--font` exports one Font; otherwise every Font in the foundry.
// The last line printed is the output folder (one Font) or the build folder (several). Exit code 0 on success; 1 with located diagnostics and nothing written.
import { bindAll, buildFont, exportFont, format, load, type Diagnostic, type OutFile } from "../src/core/index.ts";
import { NodeWorkspace, readDocumentsOrExit, readSchema } from "./node-workspace.ts";

const args = process.argv.slice(2);
const fi = args.indexOf("--font");
const onlyFont = fi >= 0 ? args[fi + 1] : undefined;
if (fi >= 0) args.splice(fi, 2);
const ws = new NodeWorkspace(args[0] ?? ".");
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
const out: { dir: string; files: OutFile[] }[] = [];
if (problems.length === 0) {
  for (const { font, bound: b } of fonts) {
    if (!b) continue;
    const bf = buildFont(b);
    note(bf.diagnostics);
    if (!bf.built) continue;
    const ex = exportFont(b, bf.built);
    note(ex.diagnostics);
    out.push({ dir: `${ws.layout.buildDir}/${font}`, files: ex.files });
  }
}

const unique = [...new Set(problems)];
if (unique.length) { console.error(unique.join("\n")); console.error(`\n${unique.length} problem(s)`); process.exit(1); }
try {
  for (const o of out) for (const f of o.files) await ws.write(`${o.dir}/${f.path}`, f.text);
} catch (e) { console.error((e as Error).message); process.exit(1); }
for (const o of out) console.log(`${o.files.length} files`);
console.log(out.length === 1 ? ws.locate(out[0]!.dir) : ws.locate(ws.layout.buildDir));
