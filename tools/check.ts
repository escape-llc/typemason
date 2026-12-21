// Validates every document against the schema, then binds every Font and checks the documents no Font reaches:
// references between documents, ports, parameters, units and names used in expressions. All the checks live in
// src/core (load and bind); this file only reads the folder and prints what they report.
// Usage: tsx tools/check.ts [dir]      Exit code: 0 with no errors (warnings are printed), 1 with any error.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parse } from "yaml";
import { bindAll, format, load } from "../src/core/index.ts";

const root = resolve(process.argv[2] ?? ".");
const schema = parse(readFileSync(new URL("../schema/typemason.v1alpha1.schema.yaml", import.meta.url), "utf8"));

const files = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) => {
  try { return readdirSync(join(root, d)).filter((f) => /\.ya?ml$/.test(f)).map((f) => join(root, d, f)); }
  catch { return []; }
});
const loaded = load(files.map((path) => ({ path: relative(root, path), text: readFileSync(path, "utf8") })), schema);
const bound = bindAll(loaded.project);
const seen = new Set<string>();
const all = [...loaded.diagnostics, ...bound.diagnostics].filter((d) => { const k = format(d); return !seen.has(k) && !!seen.add(k); });
const errors = all.filter((d) => d.severity === "error"), warnings = all.filter((d) => d.severity === "warning");

if (warnings.length) console.error(warnings.map(format).join("\n"));
if (errors.length) { console.error(errors.map(format).join("\n")); console.error(`\n${errors.length} problem(s)`); process.exit(1); }
const count = (k: string) => loaded.project.docs.filter((d) => d.kind === k).length;
console.log(`OK: ${["Part", "Filter", "Glyph", "Flavor", "Font"].map((k) => `${count(k)} ${k}`).join(", ")}${warnings.length ? ` (${warnings.length} warning(s))` : ""}`);
