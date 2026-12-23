// The job handlers that run on Node (issue #84): `check`, `export`, `compile`. They only wire the existing steps
// (tools/check-lib.ts, export-lib.ts, compile-lib.ts) to the job contract in src/core/jobs.ts: phases, progress,
// outputs (files written, relative to the workspace root) and errors as diagnostics, never exceptions.
// Args: `font` (string, optional: one Font; default every Font) for export and compile; `backend` (string, optional) for compile.
// Cancel: checked between phases, and a running back-end or proof process is killed. Each line the tools print becomes a "log" event.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Diagnostic, JobContext, JobHandler, JobRequest } from "../src/core/index.ts";
import { NodeWorkspace } from "./node-workspace.ts";
import { checkDocuments } from "./check-lib.ts";
import { exportFonts } from "./export-lib.ts";
import { compileFonts, ttfPath } from "./compile-lib.ts";

/** A workspace that remembers every path written through it. */
class RecordingWorkspace extends NodeWorkspace {
  readonly writes: string[] = [];
  override async write(path: string, data: string | Uint8Array): Promise<void> { await super.write(path, data); this.writes.push(path); }
}

const diag = (message: string, doc: string, file = ""): Diagnostic =>
  ({ severity: "error", span: { file, line: 0, col: 0, endLine: 0, endCol: 0 }, doc, path: "", text: "", message });
const hasError = (ds: Diagnostic[]): boolean => ds.some((d) => d.severity === "error");

function optString(req: JobRequest, key: string): { value?: string; error?: Diagnostic } {
  const v = req.args[key];
  if (v === undefined) return {};
  if (typeof v !== "string" || v === "") return { error: diag(`argument "${key}" must be a non-empty string, got ${JSON.stringify(v)}`, `Job/${req.kind}`) };
  return { value: v };
}

/** The check phase: every document against the schema and the cross-document rules. Returns all diagnostics. */
async function checkPhase(ws: NodeWorkspace, kind: string, ctx: JobContext, from: number, to: number): Promise<Diagnostic[]> {
  ctx.emit("check", "checking documents", from);
  let docs;
  try { docs = await ws.readDocuments(); } catch (e) { return [diag((e as Error).message, `Job/${kind}`)]; }
  if (docs.length === 0) return [diag(`no documents found: expected a foundry folder at ${join(ws.root, ws.layout.foundryDir)}`, `Job/${kind}`)];
  const { diagnostics } = checkDocuments(docs);
  ctx.emit("check", hasError(diagnostics) ? "check found problems" : "check passed", to);
  return diagnostics;
}

const fromProblems = (problems: string[], kind: string): Diagnostic[] => problems.map((p) => diag(p, `Job/${kind}`));

/** Files the proof step wrote: the two kinds of index page and everything under each Font's proof folder. */
function proofFiles(ws: NodeWorkspace): string[] {
  const b = ws.layout.buildDir, out: string[] = [];
  let entries: string[];
  try { entries = readdirSync(join(ws.root, b), { recursive: true }).map((e) => String(e).replaceAll("\\", "/")); } catch { return out; }
  for (const e of entries) {
    const parts = e.split("/");
    if (parts.at(-1) === "index.html" && parts.length <= 2) out.push(`${b}/${e}`);
    else if (parts.length >= 3 && parts[1] === "proof" && /\.\w+$/.test(parts.at(-1)!)) out.push(`${b}/${e}`);
  }
  return out;
}

export function nodeJobHandlers(root: string): Record<"check" | "export" | "compile", JobHandler> {
  return {
    async check(req, ctx) {
      const diagnostics = await checkPhase(new NodeWorkspace(root), req.kind, ctx, 0, 1);
      return { diagnostics };
    },

    async export(req, ctx) {
      const font = optString(req, "font");
      if (font.error) return { diagnostics: [font.error] };
      const ws = new RecordingWorkspace(root);
      const diagnostics = await checkPhase(ws, req.kind, ctx, 0, 0.3);
      if (hasError(diagnostics) || ctx.signal.aborted) return { diagnostics };
      ctx.emit("export", "exporting UFO and designspace", 0.4);
      const r = await exportFonts(ws, font.value);
      if (r.problems.length) return { diagnostics: [...diagnostics, ...fromProblems(r.problems, req.kind)] };
      ctx.emit("export", `exported ${r.written.length} font(s)`, 1);
      return { outputs: ws.writes, diagnostics };
    },

    async compile(req, ctx) {
      const font = optString(req, "font"), backend = optString(req, "backend");
      if (font.error || backend.error) return { diagnostics: [font.error, backend.error].filter((d): d is Diagnostic => !!d) };
      const ws = new RecordingWorkspace(root);
      const diagnostics = await checkPhase(ws, req.kind, ctx, 0, 0.1);
      if (hasError(diagnostics) || ctx.signal.aborted) return { diagnostics };
      const at = { export: 0.2, build: 0.5, proof: 0.85 };
      let proofRan = false, inProof = false;
      const r = await compileFonts(ws, font.value, undefined, true, backend.value, (phase, message) => { if (phase === "proof") proofRan = inProof = true; ctx.emit(phase, message, at[phase]); }, (line) => ctx.emit(inProof ? "proof" : "log", line), ctx.signal);
      const outputs = [...ws.writes, ...r.built.map((f) => ttfPath(ws, f)), ...(proofRan ? proofFiles(ws) : [])];
      if (r.problems.length) return { outputs, diagnostics: [...diagnostics, ...fromProblems(r.problems, req.kind)] };
      ctx.emit("proof", "done", 1);
      return { outputs, diagnostics };
    },
  };
}
