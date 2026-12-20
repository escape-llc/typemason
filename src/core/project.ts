// Load: strings in, documents out. No file access here; callers pass file text and the schema.
import { Ajv } from "ajv";
import { parseAllDocuments } from "yaml";
import { parse as parseExpr, SyntaxError as PeggySyntaxError } from "./expr.parser.js";
import type { Node } from "./expr.ts";
import type { Diagnostic, Expr, Source } from "./contracts.ts";

export interface Doc { file: string; kind: string; metadata: { name: string; labels?: Record<string, string> }; spec: any }
export interface Project { docs: Doc[]; index: Map<string, Doc> }
export interface SourceFile { path: string; text: string }

export const docId = (d: Doc) => `${d.kind}/${d.metadata.name}`;
export const error = (at: Source, message: string): Diagnostic => ({ severity: "error", at, message });
export const src = (d: Doc, path: string, text = ""): Source => ({ file: d.file, path: `${docId(d)} ${path}`, text });

/** One line a person can act on: file, document and value, then what went wrong. */
export function format(d: Diagnostic): string {
  const at = "file" in d.at ? `${d.at.file}: ${d.at.path}${d.at.text ? ` (${d.at.text})` : ""}` : `${d.at.glyph}${d.at.master ? ` / ${d.at.master}` : ""}`;
  return `${d.severity === "error" ? "error" : "warning"}: ${at}: ${d.message}`;
}

/** Parse YAML text and validate each document against the schema. Reports every problem. */
export function load(files: SourceFile[], schema: object): { project: Project; diagnostics: Diagnostic[] } {
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  const diagnostics: Diagnostic[] = [];
  const docs: Doc[] = [];
  for (const f of files) {
    for (const y of parseAllDocuments(f.text)) {
      const at = { file: f.path, path: "", text: "" };
      if (y.errors.length) { for (const e of y.errors) diagnostics.push(error(at, e.message)); continue; }
      const d = y.toJS();
      if (d == null) continue;
      const id = `${d.kind ?? "?"}/${d.metadata?.name ?? "?"}`;
      if (validate(d)) { docs.push({ ...(d as object), file: f.path } as Doc); continue; }
      for (const e of validate.errors!) if (e.keyword !== "if")
        diagnostics.push(error({ ...at, path: `${id} ${e.instancePath}` }, e.message ?? "invalid"));
    }
  }
  const index = new Map<string, Doc>();
  for (const d of docs) {
    const first = index.get(docId(d));
    if (first) diagnostics.push(error(src(d, ""), `is already defined in ${first.file}; kind plus name must be unique`));
    else index.set(docId(d), d);
  }
  return { project: { docs, index }, diagnostics };
}

const cache = new Map<string, Node | Error>();
/** Parse one expression from a document. YAML numbers are accepted as they are. */
export function toExpr(value: unknown, at: Source): Expr {
  const text = String(value);
  at = { ...at, text };
  let hit = cache.get(text);
  if (!hit) {
    try { hit = parseExpr(text); }
    catch (e) {
      if (e instanceof PeggySyntaxError) hit = new Error(`${e.message} (at column ${e.location.start.column})`);
      else hit = e as Error;
    }
    cache.set(text, hit);
  }
  if (hit instanceof Error) throw new ParseFailure(error(at, `cannot read this expression: ${hit.message}`));
  return { node: hit, source: at };
}
export class ParseFailure extends Error { constructor(readonly diagnostic: Diagnostic) { super(diagnostic.message); } }
