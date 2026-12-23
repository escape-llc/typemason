import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import type { Diagnostic } from "@core/contracts.ts";
import type { JobClient, JobState } from "../jobs/client.ts";
import { JobsView } from "./JobsView.tsx";

// Expected answers come from the slice B contract on issue #93 (view section).
afterEach(cleanup);

const diag = (severity: "error" | "warning"): Diagnostic => ({ severity, span: { file: "a.yaml", line: 1, col: 1, endLine: 1, endCol: 2 }, doc: "Part/x", path: "p", text: "t", message: "m" });
const job = (o: Partial<JobState> & { id: string; kind: string }): JobState => ({ status: "running", phase: "", progress: 0, log: [], diagnostics: [], outputs: [], ...o });

function fakeClient(initial: JobState[] = [], initialNotices: string[] = []) {
  let jobs = initial, notices = initialNotices;
  const listeners = new Set<() => void>();
  const runs: { kind: string; args?: Record<string, unknown> }[] = [];
  const cancels: string[] = [];
  const client: JobClient = {
    jobs: () => jobs,
    notices: () => notices,
    subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    run: async (kind, args) => { runs.push({ kind, args }); return "x"; },
    cancel: (id) => { cancels.push(id); },
    dispose: () => {},
  };
  const set = (j: JobState[], n: string[] = notices) => { jobs = j; notices = n; act(() => { listeners.forEach((l) => l()); }); };
  return { client, runs, cancels, set };
}

const show = (c: JobClient) => render(<ToolcribProvider><JobsView client={c} /></ToolcribProvider>);

describe("Jobs view", () => {
  it("has Run check, Run export and Run compile buttons that call client.run with that kind", () => {
    const f = fakeClient();
    show(f.client);
    for (const k of ["check", "export", "compile"]) fireEvent.click(screen.getByRole("button", { name: `Run ${k}` }));
    expect(f.runs.map((r) => r.kind)).toEqual(["check", "export", "compile"]);
  });

  it("shows no job cards before any job", () => {
    show(fakeClient().client);
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("a card is titled '<kind> · <status>' and has a progress bar named '<kind> progress' with value 0..100", () => {
    show(fakeClient([job({ id: "j1", kind: "export", status: "running", progress: 0.5 })]).client);
    expect(screen.getAllByText("export · running").length).toBeGreaterThan(0);
    const bar = screen.getByRole("progressbar", { name: "export progress" });
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
  });

  it("shows the phase text", () => {
    show(fakeClient([job({ id: "j1", kind: "compile", phase: "fontc-build" })]).client);
    expect(screen.getAllByText(/fontc-build/).length).toBeGreaterThan(0);
  });

  it("Cancel appears only while running and calls cancel with the job id", () => {
    const f = fakeClient([
      job({ id: "r1", kind: "check", status: "running" }),
      job({ id: "s1", kind: "export", status: "succeeded", progress: 1 }),
      job({ id: "f1", kind: "compile", status: "failed" }),
      job({ id: "c1", kind: "compile", status: "cancelled" }),
    ]);
    show(f.client);
    const buttons = screen.getAllByRole("button", { name: "Cancel" });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]!);
    expect(f.cancels).toEqual(["r1"]);
  });

  it("the log shows in a pre with testid job-log-<id>, one entry per line", () => {
    show(fakeClient([job({ id: "j9", kind: "check", log: ["load: a", "validate: b"] })]).client);
    const pre = screen.getByTestId("job-log-j9");
    expect(pre.tagName).toBe("PRE");
    expect(pre.textContent).toContain("load: a");
    expect(pre.textContent).toContain("validate: b");
    expect(pre.textContent!.indexOf("load: a")).toBeLessThan(pre.textContent!.indexOf("validate: b"));
  });

  it("shows 'N errors, N warnings' counted from the diagnostics", () => {
    show(fakeClient([job({ id: "j1", kind: "check", status: "failed", diagnostics: [diag("error"), diag("warning"), diag("warning")] })]).client);
    expect(screen.getAllByText(/1 errors, 2 warnings/).length).toBeGreaterThan(0);
  });

  it("shows notices as alerts", () => {
    show(fakeClient([], ["bad line from the tool"]).client);
    const alerts = screen.queryAllByRole("alert").filter((e) => (e.textContent ?? "").includes("bad line from the tool"));
    expect(alerts.length).toBeGreaterThan(0);
  });

  it("re-renders when the client notifies", () => {
    const f = fakeClient([job({ id: "j1", kind: "check", progress: 0.2 })]);
    show(f.client);
    expect(screen.getByRole("progressbar", { name: "check progress" }).getAttribute("aria-valuenow")).toBe("20");
    f.set([job({ id: "j1", kind: "check", status: "succeeded", progress: 1, log: ["done: ok"] })]);
    expect(screen.getAllByText("check · succeeded").length).toBeGreaterThan(0);
    expect(screen.getByRole("progressbar", { name: "check progress" }).getAttribute("aria-valuenow")).toBe("100");
    expect(screen.getByTestId("job-log-j1").textContent).toContain("done: ok");
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    f.set([job({ id: "j1", kind: "check", status: "succeeded", progress: 1 }), job({ id: "j2", kind: "export" })]);
    expect(screen.getAllByText("export · running").length).toBeGreaterThan(0);
  });
});
