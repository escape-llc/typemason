// The job client (issue #93 slice B): talks to the job process over JSON lines and keeps one state record per job.
// Pure: the process comes in through a port, so tests use a fake and the app uses Tauri (tauri-jobs.ts).
import { encodeCommand, parseItem, type Diagnostic } from "@core/index.ts";

export interface JobProcess { write(text: string): void; kill(): void }
export interface JobProcessPort { start(h: { onLine(line: string): void; onExit(code: number | null): void }): Promise<JobProcess> }
export type JobStatus = "running" | "succeeded" | "failed" | "cancelled";
export interface JobState { id: string; kind: string; status: JobStatus; phase: string; progress: number; log: string[]; diagnostics: Diagnostic[]; outputs: string[] }
export interface JobClient {
  jobs(): JobState[];
  notices(): string[];
  subscribe(listener: () => void): () => void;
  run(kind: string, args?: Record<string, unknown>): Promise<string>;
  cancel(id: string): void;
  dispose(): void;
}

const errorDiag = (message: string, kind: string): Diagnostic =>
  ({ severity: "error", span: { file: "", line: 0, col: 0, endLine: 0, endCol: 0 }, doc: `Job/${kind}`, path: "", text: "", message });

export function createJobClient(port: JobProcessPort, newId: () => string = () => crypto.randomUUID()): JobClient {
  let jobs: JobState[] = [];
  let notices: string[] = [];
  const listeners = new Set<() => void>();
  let proc: Promise<JobProcess> | null = null;
  let handle: JobProcess | null = null;
  let generation = 0;

  const notify = () => { for (const l of listeners) l(); };
  const update = (id: string, f: (j: JobState) => JobState) => {
    if (!jobs.some((j) => j.id === id)) return;
    jobs = jobs.map((j) => (j.id === id ? f(j) : j));
    notify();
  };
  const settleFailed = (j: JobState, message: string): JobState =>
    ({ ...j, status: "failed", diagnostics: [...j.diagnostics, errorDiag(message, j.kind)] });

  function onLine(line: string) {
    const r = parseItem(line);
    if (!r.ok) { notices = [...notices, `unreadable job output: ${r.error}`]; notify(); return; }
    const item = r.item;
    if ("ok" in item) {
      if (item.id === "") {
        notices = [...notices, ...(item.diagnostics.length ? item.diagnostics.map((d) => d.message) : ["job process reported an error"])];
        notify();
        return;
      }
      update(item.id, (j) => ({
        ...j,
        status: item.ok ? "succeeded" : item.cancelled ? "cancelled" : "failed",
        progress: item.ok ? 1 : j.progress,
        diagnostics: item.diagnostics,
        outputs: item.outputs,
      }));
    } else {
      update(item.id, (j) => ({
        ...j,
        phase: item.phase === "log" ? j.phase : item.phase,
        progress: item.progress ?? j.progress,
        log: [...j.log, `${item.phase}: ${item.message}`],
      }));
    }
  }

  function onExit(gen: number, code: number | null) {
    if (gen !== generation) return;
    proc = null; handle = null;
    const msg = `job process exited (code ${code === null ? "unknown" : code})`;
    if (!jobs.some((j) => j.status === "running")) return;
    jobs = jobs.map((j) => (j.status === "running" ? settleFailed(j, msg) : j));
    notify();
  }

  return {
    jobs: () => jobs,
    notices: () => notices,
    subscribe(l) { listeners.add(l); return () => { listeners.delete(l); }; },
    async run(kind, args) {
      const id = newId();
      jobs = [...jobs, { id, kind, status: "running", phase: "", progress: 0, log: [], diagnostics: [], outputs: [] }];
      notify();
      try {
        if (!proc) {
          const gen = ++generation;
          proc = port.start({ onLine, onExit: (code) => onExit(gen, code) });
        }
        const p = await proc;
        handle = p;
        p.write(encodeCommand({ type: "run", request: { id, kind, args: args ?? {} } }) + "\n");
      } catch (e) {
        proc = null;
        update(id, (j) => settleFailed(j, `could not start the job process: ${e instanceof Error ? e.message : String(e)}`));
      }
      return id;
    },
    cancel(id) {
      const j = jobs.find((x) => x.id === id);
      if (!j || j.status !== "running" || !handle) return;
      handle.write(encodeCommand({ type: "cancel", id }) + "\n");
    },
    dispose() {
      const p = handle; handle = null; proc = null; generation++;
      p?.kill();
    },
  };
}