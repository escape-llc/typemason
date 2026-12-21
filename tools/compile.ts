// Export each Font, build the variable font with fontc, then regenerate the proof pages (the per-font page gets a specimen
// when <font>.ttf exists). Usage: tsx tools/compile.ts [root] [--font <name>]. Exit code 0 when every Font built;
// 1 with a message for each failure (the other Fonts still run).
import { NodeWorkspace } from "./node-workspace.ts";
import { compileFonts } from "./compile-lib.ts";

const args = process.argv.slice(2);
const fi = args.indexOf("--font");
const onlyFont = fi >= 0 ? args[fi + 1] : undefined;
if (fi >= 0) args.splice(fi, 2);
const ws = new NodeWorkspace(args[0] ?? ".");
const r = await compileFonts(ws, onlyFont);
if (r.problems.length) { console.error(r.problems.join("\n")); console.error(`\n${r.problems.length} problem(s)`); process.exit(1); }
