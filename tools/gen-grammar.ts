// Regenerates src/core/expr.parser.js from src/core/expr.peggy.
// Usage: tsx tools/gen-grammar.ts          (the grammar test fails if the file is stale)
import { readFileSync, writeFileSync } from "node:fs";
import peggy from "peggy";

export function generate(): string {
  const grammar = readFileSync(new URL("../src/core/expr.peggy", import.meta.url), "utf8");
  const code = peggy.generate(grammar, { output: "source", format: "es" }) as unknown as string;
  return `// GENERATED from expr.peggy by tools/gen-grammar.ts. Do not edit.\n${code}\n`;
}
if (process.argv[1]?.endsWith("gen-grammar.ts"))
  writeFileSync(new URL("../src/core/expr.parser.js", import.meta.url), generate());
