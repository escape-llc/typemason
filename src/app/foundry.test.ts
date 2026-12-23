import { describe, expect, it } from "vitest";
import { foundryFiles, loadFoundry } from "./foundry.ts";

// Expected answers: the slice B contract on issue #94 and foundry/fonts/*.yaml (four Fonts: arcs, first-slice, round, straight).
describe("loadFoundry: fonts and codepoints", () => {
  const loaded = loadFoundry(foundryFiles()) as unknown as { fonts: string[]; codepoints: Record<string, { codepoint: number }[]> };

  it("lists the four Fonts, sorted", () => {
    expect(loaded.fonts).toEqual(["arcs", "first-slice", "round", "straight"]);
  });

  it("has codepoints for exactly those Fonts, ascending by codepoint", () => {
    expect(Object.keys(loaded.codepoints).sort()).toEqual(["arcs", "first-slice", "round", "straight"]);
    for (const name of loaded.fonts) {
      const cps = loaded.codepoints[name]!.map((x) => x.codepoint);
      expect(cps.length).toBeGreaterThan(0);
      expect(cps).toEqual([...cps].sort((a, b) => a - b));
    }
  });

  it("arcs claims 24 printable ASCII codepoints plus U+00A0, so 71 are missing (95 - 24)", () => {
    const arcs = loaded.codepoints["arcs"] as unknown as { codepoint: number; status: string }[];
    expect(arcs.filter((x) => x.status === "missing")).toHaveLength(71);
    expect(arcs.filter((x) => x.status !== "missing")).toHaveLength(24 + 1);
    expect(arcs.some((x) => x.codepoint === 0xa0)).toBe(true);
  });
});
