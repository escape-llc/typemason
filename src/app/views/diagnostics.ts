// Pure view-model for the Diagnostics screen. No React, no DOM.
import { format, type Diagnostic } from "@core/index.ts";

export interface DiagnosticRow {
  id: string;
  severity: "error" | "warning";
  file: string;
  line: number;
  col: number;
  doc: string;
  kind: string;
  name: string;
  path: string;
  text: string;
  message: string;
}

export interface RowFilter { severity?: "all" | "error" | "warning"; kind?: string; query?: string }

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function diagnosticRows(diags: Diagnostic[]): DiagnosticRow[] {
  const seen = new Set<string>();
  const rows: DiagnosticRow[] = [];
  for (const d of diags) {
    const id = format(d);
    if (seen.has(id)) continue;
    seen.add(id);
    const slash = d.doc.indexOf("/");
    rows.push({
      id, severity: d.severity, file: d.span.file, line: d.span.line, col: d.span.col,
      doc: d.doc, kind: slash < 0 ? d.doc : d.doc.slice(0, slash), name: slash < 0 ? "" : d.doc.slice(slash + 1),
      path: d.path, text: d.text, message: d.message,
    });
  }
  return rows.sort((a, b) =>
    (a.severity === b.severity ? 0 : a.severity === "error" ? -1 : 1) ||
    cmp(a.file, b.file) || a.line - b.line || a.col - b.col || cmp(a.message, b.message) || cmp(a.id, b.id));
}

export function filterRows(rows: DiagnosticRow[], f: RowFilter = {}): DiagnosticRow[] {
  const sev = f.severity ?? "all";
  const q = (f.query ?? "").trim().toLowerCase();
  return rows.filter((r) =>
    (sev === "all" || r.severity === sev) &&
    (!f.kind || r.kind === f.kind) &&
    (q === "" || [r.file, r.doc, r.path, r.text, r.message].some((s) => s.toLowerCase().includes(q))));
}

export function totals(rows: DiagnosticRow[]): { errors: number; warnings: number; total: number } {
  const errors = rows.filter((r) => r.severity === "error").length;
  return { errors, warnings: rows.length - errors, total: rows.length };
}
