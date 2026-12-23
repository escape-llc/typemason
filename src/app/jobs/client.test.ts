import { describe, expect, it } from "vitest";
import { encodeItem, parseCommand, type JobCommand, type JobEvent, type JobResult } from "@core/index.ts";
import type { Diagnostic } from "@core/contracts.ts";
import { createJobClient, type JobProcessPort } from "./client.ts";

// Expected answers come from the slice B contract on issue #93 (jobs-panel) and the wire format in jobwire.ts.
interface Handlers { onLine(line: string): void; onExit(code: number | null): void }

function fake() {
  const written: string[] = [];
  const procs: Handlers[] = [];
  const state = { kills: 0, failWith: undefined as Error | undefined };
  const port: JobProcessPort = {
    async start(h) {
      if (state.failWith) throw state.failWith;
      procs.push(h);
      return { write: (l) => { written.push(l); }, kill: () => { state.kills++; } };
    },
  };
  /** Every command written so far, decoded. */
  const commands = (): JobCommand[] => written.join("").split("\n").filter((l) => l.trim() !== "").map((l) => {
    const p = parseCommand(l);
    if (!p.ok) throw new Error(`written line is not a command: ${l}`);
    return p.command;
  });
  const cur = () => procs[procs.length - 1]!;
  const send = (i: JobEvent | JobResult) => cur().onLine(encodeItem(i));
  return { port, written, procs, state, commands, send, cur };
}

const diag = (severity: "error" | "warning", message: string): Diagnostic => ({ severity, span: { file: "a.yaml", line: 1, col: 1, endLine: 1, endCol: 2 }, doc: "Part/x", path: "p", text: "t", message });
const ev = (id: string, seq: number, phase: string, message: string, progress?: number): JobEvent => (progress === undefined ? { id, seq, phase, message } : { id, seq, phase, message, progress });
const ids = () => { let n = 0; return () => `j${++n}`; };

describe("job client: process lifecycle", () => {
  it("does not start the process until the first run", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    expect(f.procs).toHaveLength(0);
    await c.run("check");
    expect(f.procs).toHaveLength(1);
  });

  it("reuses the running process for later runs, including runs issued back to back", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    await Promise.all([c.run("check"), c.run("export")]);
    await c.run("compile");
    expect(f.procs).toHaveLength(1);
    expect(f.commands()).toHaveLength(3);
  });

  it("starts a new process on the next run after the old one exited", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    await c.run("check");
    f.cur().onExit(0);
    await c.run("check");
    expect(f.procs).toHaveLength(2);
    expect(f.commands()).toHaveLength(2);
  });

  it("a failed start makes the job failed with an error diagnostic naming the cause, without throwing", async () => {
    const f = fake();
    f.state.failWith = new Error("spawn node ENOENT");
    const c = createJobClient(f.port, ids());
    const id = await c.run("check");
    const j = c.jobs().find((x) => x.id === id)!;
    expect(j.status).toBe("failed");
    expect(j.diagnostics).toHaveLength(1);
    expect(j.diagnostics[0]!.severity).toBe("error");
    expect(j.diagnostics[0]!.message).toContain("spawn node ENOENT");
  });

  it("dispose kills the process", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    await c.run("check");
    c.dispose();
    expect(f.state.kills).toBe(1);
  });
});

describe("job client: commands", () => {
  it("run writes one run command line ending in a newline, with the id from newId", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const id = await c.run("export", { font: "arcs" });
    expect(id).toBe("j1");
    const text = f.written.join("");
    expect(text.endsWith("\n")).toBe(true);
    expect(f.commands()).toEqual([{ type: "run", request: { id: "j1", kind: "export", args: { font: "arcs" } } }]);
  });

  it("args default to an empty object", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    await c.run("check");
    expect(f.commands()).toEqual([{ type: "run", request: { id: "j1", kind: "check", args: {} } }]);
  });

  it("successive runs get successive ids from newId", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    expect(await c.run("check")).toBe("j1");
    expect(await c.run("check")).toBe("j2");
  });

  it("cancel writes a cancel command and leaves the status running", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const id = await c.run("compile");
    c.cancel(id);
    expect(f.commands()[1]).toEqual({ type: "cancel", id });
    expect(c.jobs()[0]!.status).toBe("running");
  });

  it("cancel of an unknown id writes nothing", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    await c.run("check");
    c.cancel("nope");
    expect(f.commands()).toHaveLength(1);
  });

  it("cancel of a finished job writes nothing", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const id = await c.run("check");
    f.send({ id, ok: true, outputs: [], diagnostics: [] });
    c.cancel(id);
    expect(f.commands()).toHaveLength(1);
  });
});

describe("job client: state", () => {
  it("a new job is running with empty phase, zero progress and empty arrays; jobs are oldest first", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    expect(c.jobs()).toEqual([]);
    expect(c.notices()).toEqual([]);
    await c.run("check");
    await c.run("export");
    expect(c.jobs()).toEqual([
      { id: "j1", kind: "check", status: "running", phase: "", progress: 0, log: [], diagnostics: [], outputs: [] },
      { id: "j2", kind: "export", status: "running", phase: "", progress: 0, log: [], diagnostics: [], outputs: [] },
    ]);
  });

  it("an event sets phase and progress and appends 'phase: message' to the log", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const id = await c.run("check");
    f.send(ev(id, 0, "load", "reading files", 0.25));
    f.send(ev(id, 1, "validate", "checking", 0.5));
    const j = c.jobs()[0]!;
    expect(j.phase).toBe("validate");
    expect(j.progress).toBe(0.5);
    expect(j.log).toEqual(["load: reading files", "validate: checking"]);
  });

  it("an event without progress keeps the previous progress", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const id = await c.run("check");
    f.send(ev(id, 0, "load", "a", 0.4));
    f.send(ev(id, 1, "validate", "b"));
    expect(c.jobs()[0]!.progress).toBe(0.4);
  });

  it("a log event is appended to the log but keeps the previous phase", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const id = await c.run("compile");
    f.send(ev(id, 0, "build", "starting", 0.1));
    f.send(ev(id, 1, "log", "fontc says hi"));
    const j = c.jobs()[0]!;
    expect(j.phase).toBe("build");
    expect(j.log).toEqual(["build: starting", "log: fontc says hi"]);
  });

  it("events are routed to their own job", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const a = await c.run("check");
    const b = await c.run("export");
    f.send(ev(b, 0, "write", "x", 0.9));
    expect(c.jobs().find((j) => j.id === a)!.log).toEqual([]);
    expect(c.jobs().find((j) => j.id === b)!.progress).toBe(0.9);
  });

  it("an ok result succeeds with progress 1, its outputs and diagnostics", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const id = await c.run("export");
    const w = diag("warning", "hmm");
    f.send({ id, ok: true, outputs: ["build/a.ufo"], diagnostics: [w] });
    const j = c.jobs()[0]!;
    expect(j.status).toBe("succeeded");
    expect(j.progress).toBe(1);
    expect(j.outputs).toEqual(["build/a.ufo"]);
    expect(j.diagnostics).toEqual([w]);
  });

  it("a not-ok result fails and keeps the progress reached", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const id = await c.run("check");
    f.send(ev(id, 0, "validate", "x", 0.3));
    const e = diag("error", "bad");
    f.send({ id, ok: false, outputs: [], diagnostics: [e] });
    const j = c.jobs()[0]!;
    expect(j.status).toBe("failed");
    expect(j.progress).toBe(0.3);
    expect(j.diagnostics).toEqual([e]);
  });

  it("a cancelled result gives status cancelled", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const id = await c.run("compile");
    f.send({ id, ok: false, cancelled: true, outputs: [], diagnostics: [] });
    expect(c.jobs()[0]!.status).toBe("cancelled");
  });

  it("items for unknown ids are ignored", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    await c.run("check");
    const before = JSON.stringify(c.jobs());
    f.send(ev("ghost", 0, "x", "y", 0.5));
    f.send({ id: "ghost", ok: true, outputs: [], diagnostics: [] });
    expect(JSON.stringify(c.jobs())).toBe(before);
    expect(c.jobs()).toHaveLength(1);
  });

  it("an unparseable stdout line becomes a notice and changes no job", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    await c.run("check");
    f.cur().onLine("this is not json");
    expect(c.notices()).toHaveLength(1);
    expect(c.notices()[0]!.length).toBeGreaterThan(0);
    expect(c.jobs()[0]!.status).toBe("running");
  });

  it("a result with id \"\" becomes a notice", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    await c.run("check");
    f.send({ id: "", ok: false, outputs: [], diagnostics: [diag("error", "bad command line")] });
    expect(c.notices()).toHaveLength(1);
    expect(c.jobs()[0]!.status).toBe("running");
  });

  it("exit while running fails each running job with an error diagnostic containing the exit code; finished jobs keep their status", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const done = await c.run("check");
    const a = await c.run("export");
    const b = await c.run("compile");
    f.send({ id: done, ok: true, outputs: [], diagnostics: [] });
    f.cur().onExit(7);
    const by = (id: string) => c.jobs().find((j) => j.id === id)!;
    expect(by(done).status).toBe("succeeded");
    for (const id of [a, b]) {
      expect(by(id).status).toBe("failed");
      const errs = by(id).diagnostics.filter((d) => d.severity === "error");
      expect(errs).toHaveLength(1);
      expect(errs[0]!.message).toContain("7");
    }
  });

  it("exit with a null code still fails running jobs", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    await c.run("check");
    f.cur().onExit(null);
    expect(c.jobs()[0]!.status).toBe("failed");
    expect(c.jobs()[0]!.diagnostics[0]!.severity).toBe("error");
  });

  it("jobs() returns a new array each time state changes", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    const id = await c.run("check");
    const a = c.jobs();
    f.send(ev(id, 0, "load", "x", 0.1));
    expect(c.jobs()).not.toBe(a);
  });
});

describe("job client: subscribe", () => {
  it("listeners fire on every change until unsubscribed", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    let n = 0;
    const off = c.subscribe(() => { n++; });
    const id = await c.run("check");
    const afterRun = n;
    expect(afterRun).toBeGreaterThan(0);
    f.send(ev(id, 0, "load", "x", 0.1));
    expect(n).toBeGreaterThan(afterRun);
    f.cur().onLine("garbage");
    const afterNotice = n;
    f.send({ id, ok: true, outputs: [], diagnostics: [] });
    expect(n).toBeGreaterThan(afterNotice);
    off();
    const frozen = n;
    f.send(ev("ghost", 0, "a", "b"));
    await c.run("export");
    f.cur().onLine("more garbage");
    expect(n).toBe(frozen);
  });

  it("a listener fires when the process exits and fails a job", async () => {
    const f = fake();
    const c = createJobClient(f.port, ids());
    await c.run("check");
    let n = 0;
    c.subscribe(() => { n++; });
    f.cur().onExit(1);
    expect(n).toBeGreaterThan(0);
  });
});
