import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ToolcribProvider } from "#toolcrib";
import { GlyphView } from "./GlyphView.tsx";

/* Contract: issue #122 "Contract for PR 2". GlyphView gets an optional `onEdit?(): void`. When given, a toolcrib
 * Button "Edit" is rendered in the glyph page heading area and a click calls it. Without it there is no Edit button. */

afterEach(cleanup);

type Ins = Parameters<typeof GlyphView>[0]["inspect"] extends (m: string) => infer R ? R : never;
const bb = { minX: 0, minY: 0, maxX: 200, maxY: 100 };
const ins = { instances: [], trims: [], attaches: [], diagnostics: [], bbox: bb, advance: 640, lsb: 50, rsb: 30, anchors: {}, scope: {} } as unknown as Ins;

function show(onEdit?: () => void) {
  const store = { getItem: () => null, setItem: () => {} };
  render(
    <ToolcribProvider>
      <GlyphView font="arcs" glyph="C" masters={["regular"]} inspect={() => ins} workspace="W" storage={store} onEdit={onEdit} />
    </ToolcribProvider>,
  );
}

describe("GlyphView Edit button", () => {
  it("is shown when onEdit is given", () => {
    show(vi.fn());
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("is not shown without onEdit", () => {
    show();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("a click calls onEdit once", () => {
    const onEdit = vi.fn();
    show(onEdit);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
  });
});
