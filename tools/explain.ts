// Dev helper until the real CLI (M5): tsx tools/explain.ts <glyph> <name> --master <master> [--font <font>] [foundry-dir]
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { bind, explain, format, load } from "../src/core/index.ts";
import { DEFAULT_FOUNDRY, readFoundry } from "./foundry.ts";

const a = process.argv.slice(2);
const opt = (k: string) => { const i = a.indexOf(k); return i < 0 ? undefined : a.splice(i, 2)[1]; };
const master = opt("--master"), font = opt("--font") ?? "first-slice";
const [glyph, name, dir = DEFAULT_FOUNDRY] = a;
if (!glyph || !name || !master) { console.error("usage: explain <glyph> <name> --master <master> [--font <font>] [foundry-dir]"); process.exit(2); }
const files = readFoundry(dir);
const schema = parse(readFileSync(new URL("../schema/typemason.v1alpha1.schema.yaml", import.meta.url), "utf8"));
const loaded = load(files, schema);
if (loaded.diagnostics.length) { console.error(loaded.diagnostics.map(format).join("\n")); process.exit(1); }
const bound = bind(loaded.project, font);
if (!bound.bound) { console.error(bound.diagnostics.map(format).join("\n")); process.exit(1); }
const r = explain(bound.bound, glyph, name, master);
console[r.ok ? "log" : "error"](r.text);
process.exit(r.ok ? 0 : 1);
