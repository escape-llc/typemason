// Writes the UFO 3 masters and the designspace of each Font: <build>/<font>/ufo/<master>.ufo/... and <build>/<font>/<font>.designspace.
// All the work is in the core (buildFont, exportFont) and tools/export-lib.ts; this only reads the arguments and reports.
// Usage: tsx tools/export.ts [root] [--font <name>]. `--font` exports one Font; otherwise every Font in the foundry.
// The last line printed is the output folder (one Font) or the build folder (several). Exit code 0 on success; 1 with located diagnostics and nothing written.
import { NodeWorkspace } from "./node-workspace.ts";
import { exportFonts } from "./export-lib.ts";

const args = process.argv.slice(2);
const fi = args.indexOf("--font");
const onlyFont = fi >= 0 ? args[fi + 1] : undefined;
if (fi >= 0) args.splice(fi, 2);
const ws = new NodeWorkspace(args[0] ?? ".");
const r = await exportFonts(ws, onlyFont);
if (r.problems.length) { console.error(r.problems.join("\n")); console.error(`\n${r.problems.length} problem(s)`); process.exit(1); }
for (const o of r.written) console.log(`${o.files} files`);
console.log(r.written.length === 1 ? ws.locate(r.written[0]!.dir) : ws.locate(ws.layout.buildDir));
