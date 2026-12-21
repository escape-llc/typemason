// Validates every document against the schema, then binds every Font and checks the documents no Font reaches:
// references between documents, ports, parameters, units and names used in expressions. All the checks live in
// src/core (load and bind); this file only reads the workspace and prints what they report.
// Usage: tsx tools/check.ts [root]  (the workspace root, the folder that holds the foundry; default: the current folder)
// Exit code: 0 with no errors (warnings are printed), 1 with any error.
import { format } from "../src/core/index.ts";
import { NodeWorkspace, readDocumentsOrExit } from "./node-workspace.ts";
import { checkDocuments } from "./check-lib.ts";

const ws = new NodeWorkspace(process.argv[2] ?? ".");
const { project, diagnostics: all } = checkDocuments(await readDocumentsOrExit(ws));
const errors = all.filter((d) => d.severity === "error"), warnings = all.filter((d) => d.severity === "warning");

if (warnings.length) console.error(warnings.map(format).join("\n"));
if (errors.length) { console.error(errors.map(format).join("\n")); console.error(`\n${errors.length} problem(s)`); process.exit(1); }
const count = (k: string) => project.docs.filter((d) => d.kind === k).length;
console.log(`OK: ${["Part", "Filter", "Glyph", "Flavor", "Font"].map((k) => `${count(k)} ${k}`).join(", ")}${warnings.length ? ` (${warnings.length} warning(s))` : ""}`);
