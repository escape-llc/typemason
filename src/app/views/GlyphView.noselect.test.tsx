import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";

// Contract: issue #122 bug report, point 5: the glyph page's drawing area is user-select: none too.
afterEach(cleanup);
type Ins = Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
const ins = { instances: [{ id: "s1", part: "spline", kind: "stroke", closed: false, params: {}, knots: [{ name: "a", at: [0, 0], dir: 0, width: 10 }], ports: [], outline: [{ id: "s1.0", start: [0, 0], segments: [{ type: "line", to: [10, 0] }, { type: "line", to: [10, 10] }] }], bbox: bb, pointCount: 6, segmentTypes: [["line"]] }], trims: [], attaches: [], diagnostics: [], bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {}, scope: {} } as unknown as Ins;

describe("glyph view drawing area", () => {
  it("drawing-area (and the svg in it) is user-select: none", () => {
    const store = { getItem: () => null, setItem: () => {} };
    render(<ToolcribProvider><GlyphView font="arcs" glyph="C" masters={["regular"]} inspect={() => ins} workspace="W" storage={store} /></ToolcribProvider>);
    const area = screen.getByTestId("drawing-area");
    const none = (el: Element | null) => {
      for (let e = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e) as CSSStyleDeclaration & { webkitUserSelect?: string };
        const st = (e as HTMLElement).style as CSSStyleDeclaration & { webkitUserSelect?: string };
        if ([cs.userSelect, cs.webkitUserSelect, st.userSelect, st.webkitUserSelect].includes("none") || /user-select:\s*none/.test(e.getAttribute("style") ?? "")) return true;
        if (e === area) break;
      }
      return false;
    };
    expect(none(area)).toBe(true);
    expect(none(screen.getByRole("img", { name: "C regular" }))).toBe(true);
  });
});
