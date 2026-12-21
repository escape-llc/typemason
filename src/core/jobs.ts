// The job contract (issue #84, SPEC section 14 "Jobs"). A job is one request that runs a named handler and streams events,
// then ends with exactly one result. Pure: no Node, DOM or timers; handlers are given in. Everything here is plain JSON, so
// whatever carries it (a CLI, Tauri commands, JSON lines) is a later choice.
import type { Diagnostic } from "./contracts.ts";

export interface JobRequest { id: string; kind: string; args: Record<string, unknown> }
/** One step of progress. `seq` counts 0,1,2,... per job. `progress` is in [0,1] and never decreases within a job. */
export interface JobEvent { id: string; seq: number; phase: string; message: string; progress?: number }
/** The last item of every job. Told apart from a JobEvent by having `ok` (a result has no `seq`). `outputs` are workspace-relative and sorted. */
export interface JobResult { id: string; ok: boolean; cancelled?: boolean; outputs: string[]; diagnostics: Diagnostic[] }
export interface JobContext { emit(phase: string, message: string, progress?: number): void; signal: AbortSignal }
export type JobHandler = (req: JobRequest, ctx: JobContext) => Promise<{ outputs?: string[]; diagnostics?: Diagnostic[] }>;
export interface JobRunner { run(req: JobRequest): AsyncIterable<JobEvent | JobResult>; cancel(id: string): boolean }

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function createJobRunner(handlers: Record<string, JobHandler>): JobRunner {
  const live = new Map<string, AbortController>();

  async function* run(req: JobRequest): AsyncGenerator<JobEvent | JobResult> {
    const { id, kind } = req;
    if (live.has(id)) {
      yield { id, seq: 0, phase: "error", message: `a job with id "${id}" is already running` };
      yield { id, ok: false, outputs: [], diagnostics: [] };
      return;
    }
    const handler = Object.hasOwn(handlers, kind) ? handlers[kind] : undefined;
    if (!handler) {
      yield { id, seq: 0, phase: "error", message: `unknown job kind "${kind}"; known kinds: ${Object.keys(handlers).sort().join(", ") || "(none)"}` };
      yield { id, ok: false, outputs: [], diagnostics: [] };
      return;
    }

    const ac = new AbortController();
    live.set(id, ac);
    let cancelled = false;
    ac.signal.addEventListener("abort", () => { cancelled = true; }, { once: true });
    const queue: JobEvent[] = [];
    let seq = 0, last = 0, settled = false, wake: (() => void) | undefined;
    const poke = () => { const w = wake; wake = undefined; w?.(); };
    const emit = (phase: string, message: string, progress?: number): void => {
      if (settled) return;
      const e: JobEvent = { id, seq: seq++, phase, message };
      if (progress !== undefined) { last = Math.max(last, Math.min(1, Math.max(0, progress))); e.progress = last; }
      queue.push(e);
      poke();
    };

    let outcome: { outputs?: string[]; diagnostics?: Diagnostic[] } = {}, failure: string | undefined;
    void (async () => handler(req, { emit, signal: ac.signal }))().then(
      (v) => { outcome = v ?? {}; },
      (e) => { failure = messageOf(e); },
    ).then(() => { settled = true; if (live.get(id) === ac) live.delete(id); poke(); });

    try {
      for (;;) {
        while (queue.length) yield queue.shift()!;
        if (settled) break;
        await new Promise<void>((r) => { wake = r; });
      }
      if (failure !== undefined) yield { id, seq: seq++, phase: "error", message: failure };
      const diagnostics = [...(outcome.diagnostics ?? [])];
      // The failure goes in the result too, so a caller that only reads the result still sees why.
      if (failure !== undefined) diagnostics.push({ severity: "error", span: { file: "", line: 0, col: 0, endLine: 0, endCol: 0 }, doc: `Job/${kind}`, path: "", text: "", message: failure });
      const result: JobResult = {
        id,
        ok: failure === undefined && !cancelled && !diagnostics.some((d) => d.severity === "error"),
        outputs: [...new Set(outcome.outputs ?? [])].sort(),
        diagnostics,
      };
      if (cancelled) result.cancelled = true;
      yield result;
    } finally {
      // A consumer that stops early abandons the job: stop the handler and free the id.
      if (!settled) ac.abort();
      if (live.get(id) === ac) live.delete(id);
    }
  }

  return {
    run,
    cancel(id) {
      const ac = live.get(id);
      if (!ac) return false;
      ac.abort();
      return true;
    },
  };
}
