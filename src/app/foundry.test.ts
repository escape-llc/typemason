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

// Slice A contract on issue #96: Loaded gains masters (the Font's master names in the Font's order) and inspect(font, glyph, master).
// foundry/fonts/arcs.yaml lists masters regular, bold, condensed, bold-condensed.
import { parse } from "yaml";
import { bindAll, inspectGlyph, load } from "@core/index.ts";
import schemaText from "../../schema/typemason.v1alpha1.schema.yaml?raw";

describe("loadFoundry: masters and inspect", () => {
  type Ext = { masters: Record<string, string[]>; inspect(font: string, glyph: string, master: string): unknown };
  const loaded = loadFoundry(foundryFiles()) as unknown as Ext;

  it("arcs has its four masters in the Font's order", () => {
    expect(loaded.masters["arcs"]).toEqual(["regular", "bold", "condensed", "bold-condensed"]);
  });

  it("has an entry for every Font", () => {
    expect(Object.keys(loaded.masters).sort()).toEqual(["arcs", "first-slice", "round", "straight"]);
  });

  it("inspect equals inspectGlyph on the bound Font", () => {
    const bound = bindAll(load(foundryFiles(), parse(schemaText)).project).results.find((r) => r.font === "arcs")!.bound!;
    for (const [g, m] of [["C", "regular"], ["e", "bold-condensed"]] as const) {
      expect(loaded.inspect("arcs", g, m)).toEqual(inspectGlyph(bound, g, m));
    }
    const c = loaded.inspect("arcs", "C", "regular") as { advance: number; instances: unknown[] };
    expect(c.advance).toBeGreaterThan(0);
    expect(c.instances.length).toBeGreaterThan(0);
  });

  it("is null for an unknown Font", () => {
    expect(loaded.inspect("nope", "C", "regular")).toBeNull();
  });
});
