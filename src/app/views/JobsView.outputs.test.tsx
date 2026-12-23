import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import type { JobClient, JobState } from "../jobs/client.ts";
import { JobsView } from "./JobsView.tsx";

// Expected answers come from the #93 slice C contract (job outputs in the app).
afterEach(cleanup);

const job = (o: Partial<JobState> & { id: string; kind: string }): JobState => ({ status: "succeeded", phase: "", progress: 1, log: [], diagnostics: [], outputs: [], ...o });
const client = (jobs: JobState[]): JobClient => ({ jobs: () => jobs, notices: () => [], subscribe: () => () => {}, run: async () => "x", cancel: () => {}, dispose: () => {} });
const show = (jobs: JobState[], readOutput?: (p: string) => Promise<string>) =>
  render(<ToolcribProvider><JobsView client={client(jobs)} readOutput={readOutput} /></ToolcribProvider>);
const dataUrl = (text: string) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
const click = (path: string) => fireEvent.click(screen.getByRole("button", { name: path }));

describe("Job outputs", () => {
  it("shows no Outputs list when a job has no outputs", () => {
    show([job({ id: "j1", kind: "export" })]);
    expect(screen.queryByText("Outputs")).toBeNull();
  });

  it("lists one button per output path, in order", () => {
    show([job({ id: "j1", kind: "export", outputs: ["build/b.svg", "build/a.ufo", "build/c.svg"] })]);
    const names = ["build/b.svg", "build/a.ufo", "build/c.svg"];
    expect(screen.getAllByText("Outputs").length).toBeGreaterThan(0);
    const btns = names.map((n) => screen.getByRole("button", { name: n }));
    for (let i = 1; i < btns.length; i++) expect(btns[i - 1]!.compareDocumentPosition(btns[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("clicking an .svg reads it and previews it as an img with a data URL", async () => {
    const text = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>';
    const reads: string[] = [];
    show([job({ id: "j1", kind: "export", outputs: ["build/proof.svg"] })], async (p) => { reads.push(p); return text; });
    click("build/proof.svg");
    const pv = await screen.findByTestId("output-preview");
    expect(reads).toEqual(["build/proof.svg"]);
    expect(pv.textContent).toContain("build/proof.svg");
    const img = pv.querySelector("img")!;
    expect(img.getAttribute("alt")).toBe("build/proof.svg");
    expect(img.getAttribute("src")).toBe(dataUrl(text));
  });

  it("treats .SVG case-insensitively", async () => {
    const reads: string[] = [];
    show([job({ id: "j1", kind: "export", outputs: ["P.SVG"] })], async (p) => { reads.push(p); return "<svg/>"; });
    click("P.SVG");
    await screen.findByTestId("output-preview");
    expect(reads).toEqual(["P.SVG"]);
  });

  it("never injects the file text as markup", async () => {
    const text = '<svg><script>window.__pwned = 1</script></svg>';
    show([job({ id: "j1", kind: "export", outputs: ["x.svg"] })], async () => text);
    click("x.svg");
    const pv = await screen.findByTestId("output-preview");
    expect(document.querySelector("script")).toBeNull();
    expect(pv.querySelector("svg")).toBeNull();
    expect(pv.querySelector("img")!.getAttribute("src")).toBe(dataUrl(text));
  });

  it("shows one preview at a time; a second click replaces it", async () => {
    show([job({ id: "j1", kind: "export", outputs: ["a.svg", "b.svg"] })], async (p) => `<svg>${p}</svg>`);
    click("a.svg");
    await screen.findByTestId("output-preview");
    click("b.svg");
    await waitFor(() => expect(screen.getByTestId("output-preview").querySelector("img")!.getAttribute("alt")).toBe("b.svg"));
    expect(screen.getAllByTestId("output-preview")).toHaveLength(1);
  });

  it("a non-SVG click does not read and shows no preview", async () => {
    const reads: string[] = [];
    show([job({ id: "j1", kind: "export", outputs: ["a.ufo"] })], async (p) => { reads.push(p); return ""; });
    click("a.ufo");
    await act(async () => { await Promise.resolve(); });
    expect(reads).toEqual([]);
    expect(screen.queryByTestId("output-preview")).toBeNull();
  });

  it("without readOutput, clicking does nothing and does not throw", async () => {
    show([job({ id: "j1", kind: "export", outputs: ["a.svg"] })]);
    expect(() => click("a.svg")).not.toThrow();
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId("output-preview")).toBeNull();
  });

  it("a rejected read shows an alert with the path and message, and no preview", async () => {
    show([job({ id: "j1", kind: "export", outputs: ["gone.svg"] })], async () => { throw new Error("disk on fire"); });
    click("gone.svg");
    await waitFor(() => {
      const a = screen.queryAllByRole("alert").filter((e) => (e.textContent ?? "").includes("gone.svg") && (e.textContent ?? "").includes("disk on fire"));
      expect(a.length).toBeGreaterThan(0);
    });
    expect(screen.queryByTestId("output-preview")).toBeNull();
  });

  it("a late result for an earlier click does not replace a newer preview", async () => {
    let resolveA!: (s: string) => void;
    const slow = new Promise<string>((r) => { resolveA = r; });
    show([job({ id: "j1", kind: "export", outputs: ["a.svg", "b.svg"] })], (p) => (p === "a.svg" ? slow : Promise.resolve("<svg>B</svg>")));
    click("a.svg");
    click("b.svg");
    await waitFor(() => expect(screen.getByTestId("output-preview").querySelector("img")!.getAttribute("alt")).toBe("b.svg"));
    await act(async () => { resolveA("<svg>A</svg>"); await Promise.resolve(); });
    const img = screen.getByTestId("output-preview").querySelector("img")!;
    expect(img.getAttribute("alt")).toBe("b.svg");
    expect(img.getAttribute("src")).toBe(dataUrl("<svg>B</svg>"));
  });
});

describe("Job outputs, extra cases", () => {
  it("clicking an svg with no readOutput raises no error event and shows nothing", async () => {
    const errors: unknown[] = [];
    const onError = (e: ErrorEvent) => { errors.push(e.error ?? e.message); e.preventDefault(); };
    window.addEventListener("error", onError);
    try {
      show([job({ id: "j1", kind: "export", outputs: ["a.svg"] })]);
      click("a.svg");
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    } finally { window.removeEventListener("error", onError); }
    expect(errors).toEqual([]);
    expect(screen.queryByTestId("output-preview")).toBeNull();
    expect(screen.queryAllByRole("alert").some((e) => (e.textContent ?? "").includes("a.svg"))).toBe(false);
  });

  it("a rejected read after a good preview removes that preview and shows the error", async () => {
    show([job({ id: "j1", kind: "export", outputs: ["a.svg", "b.svg"] })], async (p) => { if (p === "b.svg") throw new Error("nope"); return "<svg>A</svg>"; });
    click("a.svg");
    await screen.findByTestId("output-preview");
    click("b.svg");
    await waitFor(() => expect(screen.queryByTestId("output-preview")).toBeNull());
    expect(screen.queryAllByRole("alert").some((e) => (e.textContent ?? "").includes("b.svg") && (e.textContent ?? "").includes("nope"))).toBe(true);
  });

  it("a good read after an error clears the error alert and shows the preview", async () => {
    show([job({ id: "j1", kind: "export", outputs: ["bad.svg", "ok.svg"] })], async (p) => { if (p === "bad.svg") throw new Error("kaput"); return "<svg>ok</svg>"; });
    click("bad.svg");
    await waitFor(() => expect(screen.queryAllByRole("alert").some((e) => (e.textContent ?? "").includes("kaput"))).toBe(true));
    click("ok.svg");
    const pv = await screen.findByTestId("output-preview");
    expect(pv.querySelector("img")!.getAttribute("alt")).toBe("ok.svg");
    expect(screen.queryAllByRole("alert").some((e) => (e.textContent ?? "").includes("kaput"))).toBe(false);
  });
});
