import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";
import { layersKey } from "./glyphview.ts";

// Expected answers: the slice A contract on issue #96 and the hand-built Inspected below (counts worked out in comments).
afterEach(cleanup);

type Ins = Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;
const span = { file: "a.yaml", line: 1, col: 1, endLine: 1, endCol: 2 };
const diag = (message: string) => ({ severity: "warning", span, doc: "Glyph/x", path: "p", text: "t", message });

// Stroke "s1" (part bar): 3 knots, handles in B, out B, in C = 3 handles, 2 ports, 2 contours.
// Shape "sh1" (part dot): no knots, no ports, 1 contour. So 3 outline paths, 1 skeleton path, 3 knot circles,
// 3 handle lines + 3 handle circles, 2 port circles.
const sq = (id: string) => ({ id, start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] });
const box = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
const make = (diagnostics: unknown[] = []): Ins => ({
  instances: [
    {
      id: "s1", part: "bar", kind: "stroke", closed: false, params: {},
      knots: [
        { at: [0, 0], dir: 0, width: 10 },
        { at: [100, 0], dir: 0, width: 10, handleIn: [50, 0], handleOut: [150, 0] },
        { at: [200, 100], dir: 0, width: 10, handleIn: [180, 0] },
      ],
      ports: [{ name: "a", at: [0, 0] }, { name: "b", at: [200, 100] }],
      outline: [sq("s1.0"), sq("s1.1")], bbox: box, pointCount: 12, segmentTypes: [["line", "line"], ["line", "line"]],
    },
    { id: "sh1", part: "dot", kind: "shape", closed: true, params: {}, knots: [], ports: [], outline: [sq("sh1.0")], bbox: box, pointCount: 6, segmentTypes: [["line", "line"]] },
  ],
  trims: [], attaches: [], diagnostics, bbox: box, advance: 640, lsb: 50, rsb: 30, anchors: {},
}) as unknown as Ins;

function fakeStorage(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, map: m };
}

function show(o: { masters?: string[]; ins?: Ins; storage?: ReturnType<typeof fakeStorage>; calls?: string[] } = {}) {
  const storage = o.storage ?? fakeStorage();
  const calls = o.calls ?? [];
  const ins = o.ins ?? make();
  const r = render(
    <ToolcribProvider>
      <GlyphView font="arcs" glyph="C" masters={o.masters ?? ["regular", "bold"]} inspect={(m) => { calls.push(m); return ins; }} workspace="W" storage={storage} />
    </ToolcribProvider>,
  );
  return { storage, calls, r };
}
const svg = () => screen.getByRole("img", { name: "C regular" });
const layer = (id: string) => svg().querySelector(`g[data-layer="${id}"]`);
const sw = (label: string) => (screen.queryAllByRole("switch", { name: label })[0] ?? screen.getByRole("checkbox", { name: label })) as HTMLInputElement;
const isOn = (label: string) => { const e = sw(label); return e.getAttribute("aria-checked") === "true" || (e as HTMLInputElement).checked === true; };

describe("GlyphView", () => {
  it("has the heading and a drawing named '<glyph> <master>'", () => {
    show();
    expect(screen.getByRole("heading", { name: "Glyph C (arcs)" })).toBeTruthy();
    expect(svg()).toBeTruthy();
  });

  it("shows the Master group only with more than one master, and re-inspects on switching", () => {
    const { calls } = show();
    const group = ["group", "radiogroup", "toolbar"].map((r) => screen.queryAllByRole(r, { name: /^master$/i })[0]).find(Boolean)!;
    expect(group).toBeTruthy();
    expect(calls[0]).toBe("regular");
    const item = ["radio", "button"].map((r) => within(group).queryAllByRole(r, { name: "bold" })[0]).find(Boolean)!;
    fireEvent.click(item);
    expect(calls[calls.length - 1]).toBe("bold");
    expect(screen.getByRole("img", { name: "C bold" })).toBeTruthy();
  });

  it("has no Master group with a single master", () => {
    show({ masters: ["regular"] });
    expect(screen.queryAllByRole("group", { name: /^master$/i })).toHaveLength(0);
    expect(screen.queryAllByRole("radiogroup", { name: /^master$/i })).toHaveLength(0);
  });

  it("has one switch per layer, set from the defaults", () => {
    show();
    const want: Record<string, boolean> = { Outline: true, Skeleton: true, Knots: true, Labels: true, Handles: false, Ports: false, Guides: true, Diagnostics: true };
    for (const [l, on] of Object.entries(want)) expect(isOn(l), l).toBe(on);
  });

  it("reads stored state on mount", () => {
    show({ storage: fakeStorage({ [layersKey("W")]: '{"handles":true,"outline":false}' }) });
    expect(isOn("Handles")).toBe(true);
    expect(isOn("Outline")).toBe(false);
    expect(layer("handles")).not.toBeNull();
    expect(layer("outline")).toBeNull();
  });

  it("toggling saves the whole record under layersKey(workspace)", () => {
    const { storage } = show();
    fireEvent.click(sw("Handles"));
    expect(JSON.parse(storage.map.get(layersKey("W"))!)).toEqual({ outline: true, skeleton: true, knots: true, labels: true, handles: true, ports: false, guides: true, diagnostics: true });
    fireEvent.click(sw("Outline"));
    expect(JSON.parse(storage.map.get(layersKey("W"))!)).toMatchObject({ outline: false, handles: true });
    expect(layer("outline")).toBeNull();
    expect(layer("handles")).not.toBeNull();
  });

  it("draws only the default layers at first", () => {
    show();
    for (const id of ["outline", "skeleton", "knots", "guides"]) expect(layer(id), id).not.toBeNull();
    for (const id of ["handles", "ports"]) expect(layer(id), id).toBeNull();
  });

  it("counts elements per layer", () => {
    show({ storage: fakeStorage({ [layersKey("W")]: '{"handles":true,"ports":true}' }) });
    expect(layer("outline")!.querySelectorAll("path")).toHaveLength(3);
    expect(layer("skeleton")!.querySelectorAll("path")).toHaveLength(1);
    expect(layer("knots")!.querySelectorAll("circle")).toHaveLength(3);
    expect(layer("handles")!.querySelectorAll("line")).toHaveLength(3);
    expect(layer("handles")!.querySelectorAll("circle")).toHaveLength(3);
    expect(layer("ports")!.querySelectorAll("circle")).toHaveLength(2);
    expect(layer("guides")!.querySelectorAll("line").length).toBeGreaterThanOrEqual(4);
  });

  it("shows advance, lsb, rsb and the instance list", () => {
    show();
    const t = document.body.textContent ?? "";
    expect(t).toMatch(/advance 640/);
    expect(t).toMatch(/lsb 50/);
    expect(t).toMatch(/rsb 30/);
    // The per-instance text lines became the Parts list (refactor contract on #96): rows hold id, part and points.
    const row = (id: string) => screen.getByTestId(`part-row-${id}`).textContent ?? "";
    expect(row("s1")).toMatch(/s1/); expect(row("s1")).toMatch(/bar/); expect(row("s1")).toMatch(/12 points/);
    expect(row("sh1")).toMatch(/sh1/); expect(row("sh1")).toMatch(/dot/); expect(row("sh1")).toMatch(/6 points/);
  });

  it("says No problems when there are no diagnostics", () => {
    show();
    expect(screen.getByText(/No problems/)).toBeTruthy();
  });

  it("lists diagnostic messages when the diagnostics layer is on, and hides them when off", () => {
    show({ ins: make([diag("first thing"), diag("second thing")]) });
    const list = screen.getByTestId("diagnostics");
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([expect.stringContaining("first thing"), expect.stringContaining("second thing")]);
    expect(screen.queryByText(/No problems/)).toBeNull();
    fireEvent.click(sw("Diagnostics"));
    expect(screen.queryByText(/first thing/)).toBeNull();
  });
});
