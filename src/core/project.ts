// Load: strings in, documents out. No file access here; callers pass file text and the schema.
// Every document remembers where each of its values sits in the file, so every problem can be located.
import { Ajv } from "ajv";
import { isMap, isScalar, isSeq, parseAllDocuments } from "yaml";
import { parse as parseExpr, SyntaxError as PeggySyntaxError } from "./expr.parser.js";
import type { Node } from "./expr.ts";
import type { Diagnostic, Expr, Source, Span } from "./contracts.ts";

/**
 * A loaded document. `spans` maps a path ("spec.use[1].part", "" for the whole document) to the
 * [start, end) offsets of that value in `text`, and whether it is a plain (unquoted) scalar.
 * `text` is the file with any BOM removed, so offsets and columns never count the BOM.
 */
export interface Doc {
  file: string; kind: string; metadata: { name: string; labels?: Record<string, string> }; spec: any;
  text: string; spans: Record<string, [number, number, boolean]>; lines: number[];
}
export interface Project { docs: Doc[]; index: Map<string, Doc> }
export interface SourceFile { path: string; text: string }

export const docId = (d: Doc) => `${d.kind}/${d.metadata.name}`;
export const normPath = (p: string) => p.replace(/\\/g, "/");

// ---------------------------------------------------------------- positions
const lineStarts = (text: string): number[] => {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) out.push(i + 1);
  return out;
};
/** 1-based line and column of a UTF-16 offset. A CRLF is one line break; the CR is the last column of its line. */
function lineCol(lines: number[], off: number): [number, number] {
  let lo = 0, hi = lines.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lines[mid]! <= off) lo = mid; else hi = mid - 1; }
  return [lo + 1, off - lines[lo]! + 1];
}
const spanOf = (file: string, lines: number[], start: number, end: number): Span => {
  const [line, col] = lineCol(lines, start), [endLine, endCol] = lineCol(lines, end);
  return { file, line, col, endLine, endCol };
};

/** Offsets of every value in a document, by path. */
function indexSpans(root: unknown): Record<string, [number, number, boolean]> {
  const out: Record<string, [number, number, boolean]> = {};
  const walk = (node: any, path: string) => {
    if (!node?.range) return;
    out[path] = [node.range[0], node.range[1], isScalar(node) && node.type === "PLAIN"];
    if (isMap(node)) for (const pair of node.items) {
      const k = String(isScalar(pair.key) ? pair.key.value : (pair.key as any));
      walk(pair.value, path ? `${path}.${k}` : k);
    } else if (isSeq(node)) node.items.forEach((it, i) => walk(it, `${path}[${i}]`));
  };
  walk(root, "");
  return out;
}
const parentPath = (p: string) => { const m = /(\.[^.[\]]+|\[\d+\])$/.exec(p); return m ? p.slice(0, m.index) : ""; };

/** Where a value sits. A path with no node of its own resolves to the nearest enclosing value. */
export function locate(d: Doc, path: string): { span: Span; text: string; plain: boolean; path: string } {
  let p = path;
  while (!Object.hasOwn(d.spans, p) && p !== "") p = parentPath(p);
  const hit = d.spans[p];
  if (!hit) return { span: spanOf(d.file, d.lines, 0, 0), text: "", plain: false, path: p };
  return { span: spanOf(d.file, d.lines, hit[0], hit[1]), text: d.text.slice(hit[0], hit[1]), plain: hit[2], path: p };
}

// ---------------------------------------------------------------- diagnostics
export const src = (d: Doc, path: string): Source => { const l = locate(d, path); return { span: l.span, doc: docId(d), path: l.path, text: l.text }; };
const make = (severity: "error" | "warning", s: Source, message: string): Diagnostic =>
  ({ severity, span: s.span, doc: s.doc, path: s.path, text: s.text, message });
export const error = (s: Source, message: string): Diagnostic => make("error", s, message);
export const warning = (s: Source, message: string): Diagnostic => make("warning", s, message);
/** A problem with no place in a source file (a name that was never loaded). */
export const nowhere = (doc: string, message: string, severity: "error" | "warning" = "error"): Diagnostic =>
  ({ severity, span: { file: "", line: 1, col: 1, endLine: 1, endCol: 1 }, doc, path: "", text: "", message });

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);   // UTF-16 code units, never localeCompare
/** Sorted by file, line, column, then message; the same problem seen twice is reported once. */
export function tidy(ds: Diagnostic[]): Diagnostic[] {
  const seen = new Map<string, Diagnostic>();
  for (const d of ds) {
    const s = d.span;
    seen.set(JSON.stringify([d.severity, s.file, s.line, s.col, s.endLine, s.endCol, d.doc, d.path, d.message]), d);
  }
  return [...seen.values()].sort((a, b) =>
    cmpStr(a.span.file, b.span.file) || a.span.line - b.span.line || a.span.col - b.span.col || cmpStr(a.message, b.message));
}

/** One line a person can act on: `file:line:col: error: Kind/name path (value): reason`. */
export function format(d: Diagnostic): string {
  const flat = (s: string) => s.replace(/\r\n|\r|\n/g, "\\n");
  const where = [d.doc, d.path].filter(Boolean).join(" ");
  const text = d.text ? ` (${flat(d.text.length > 100 ? `${d.text.slice(0, 100)}...` : d.text)})` : "";
  return `${d.span.file}:${d.span.line}:${d.span.col}: ${d.severity}: ${where ? `${where}${text}: ` : ""}${flat(d.message)}`;
}

// ---------------------------------------------------------------- load
const jsonPath = (d: any, pointer: string): string => {
  let out = "", cur = d;
  for (const raw of pointer.split("/").slice(1)) {
    const seg = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    out += Array.isArray(cur) ? `[${seg}]` : out ? `.${seg}` : seg;
    cur = cur?.[seg];
  }
  return out;
};

/** Parse YAML text and validate each document against the schema. Reports every problem. */
export function load(files: SourceFile[], schema: object): { project: Project; diagnostics: Diagnostic[] } {
  const validate = new Ajv({ allErrors: true, strict: false }).compile(schema);
  const diagnostics: Diagnostic[] = [];
  const docs: Doc[] = [];
  for (const f of files) {
    const file = normPath(f.path);
    const text = f.text.charCodeAt(0) === 0xfeff ? f.text.slice(1) : f.text;
    const lines = lineStarts(text);
    for (const y of parseAllDocuments(text, { prettyErrors: false })) {
      if (y.errors.length) {
        for (const e of y.errors) {
          const [a, b] = e.pos ?? [0, 0];
          diagnostics.push({ severity: "error", span: spanOf(file, lines, a, b), doc: "", path: "", text: text.slice(a, b), message: e.message });
        }
        continue;
      }
      const d: any = y.toJS();
      if (d == null) continue;
      const spans = indexSpans(y.contents);
      const kind = String(d?.kind ?? "?"), name = String(d?.metadata?.name ?? "?");
      const doc = { file, kind, metadata: { name }, spec: undefined, text, spans, lines } as Doc;
      if (validate(d)) { docs.push({ ...(d as object), file, text, spans, lines } as Doc); continue; }
      for (const e of validate.errors!) {
        if (e.keyword === "if") continue;
        const tuning = e.keyword === "not" && kind === "Flavor" && e.schemaPath.includes("/then/");
        const extra = e.params?.additionalProperty ?? e.params?.propertyName;
        const message = tuning ? "a Tuning flavor can only change numbers, not swap parts or glyphs or add filters"
          : `${e.message ?? "invalid"}${extra ? ` (${extra})` : ""}`;
        diagnostics.push(error(src(doc, jsonPath(d, e.instancePath)), message));
      }
    }
  }
  const index = new Map<string, Doc>();
  for (const d of docs) if (!index.has(docId(d))) index.set(docId(d), d);   // the first one wins; bind reports the rest
  const project = { docs, index };
  diagnostics.push(...duplicates(project));
  return { project, diagnostics: tidy(diagnostics) };
}

/** Documents whose kind and name are already taken by an earlier one. */
export const duplicates = (p: Project): Diagnostic[] => p.docs.filter((d) => p.index.get(docId(d)) !== d).map((d) =>
  error(src(d, "metadata.name"), `is already defined in ${p.index.get(docId(d))!.file}; kind plus name must be unique`));

// ---------------------------------------------------------------- expressions
interface Parsed { node?: Node; message?: string; offset?: number }
const cache = new Map<string, Parsed>();
/**
 * Parse one expression from a document. The text is the YAML string as it is; a YAML number is read from its
 * exact source slice. A syntax error in a plain one-line scalar points at the offending character; any other
 * error spans the whole scalar.
 */
export function toExpr(value: unknown, d: Doc, path: string): Expr {
  const at = locate(d, path);
  const source: Source = { span: at.span, doc: docId(d), path: at.path, text: at.text };
  const text = typeof value === "string" || at.path !== path ? String(value) : at.text;
  let hit = cache.get(text);
  if (!hit) {
    try { hit = { node: parseExpr(text) }; }
    catch (e) {
      if (e instanceof PeggySyntaxError) hit = { message: `${e.message} (at column ${e.location.start.column})`, offset: e.expected === null ? undefined : e.location.start.offset };
      else hit = { message: (e as Error).message };
    }
    cache.set(text, hit);
  }
  if (!hit.node) {
    let span = at.span;
    if (hit.offset !== undefined && at.plain && text === at.text && !/[\r\n]/.test(text) && hit.offset < text.length)
      span = { ...span, col: span.col + hit.offset, endCol: span.col + hit.offset + 1 };
    throw new ParseFailure({ ...error(source, `cannot read this expression: ${hit.message}`), span });
  }
  return { node: hit.node, source };
}
export class ParseFailure extends Error { constructor(readonly diagnostic: Diagnostic) { super(diagnostic.message); } }
