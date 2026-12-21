// Dev helper until the real CLI (M5): tsx tools/explain.ts <glyph> <name> --master <master> [--font <font>] [root]
// `root` is the workspace root (the folder that holds the foundry; default: the current folder).
import { bind, explain, format, load } from "../src/core/index.ts";
import { NodeWorkspace, readDocumentsOrExit, readSchema } from "./node-workspace.ts";

const a = process.argv.slice(2);
const opt = (k: string) => { const i = a.indexOf(k); return i < 0 ? undefined : a.splice(i, 2)[1]; };
const master = opt("--master"), font = opt("--font") ?? "first-slice";
const [glyph, name, root = "."] = a;
if (!glyph || !name || !master) { console.error("usage: explain <glyph> <name> --master <master> [--font <font>] [root]"); process.exit(2); }
const files = await readDocumentsOrExit(new NodeWorkspace(root));
const loaded = load(files, readSchema());
if (loaded.diagnostics.length) { console.error(loaded.diagnostics.map(format).join("\n")); process.exit(1); }
const bound = bind(loaded.project, font);
if (!bound.bound) { console.error(bound.diagnostics.map(format).join("\n")); process.exit(1); }
const r = explain(bound.bound, glyph, name, master);
console[r.ok ? "log" : "error"](r.text);
process.exit(r.ok ? 0 : 1);
