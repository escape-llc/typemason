import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { bindAll, format, load, type Diagnostic } from "@core/index.ts";
import schemaText from "../../../schema/typemason.v1alpha1.schema.yaml?raw";
import { foundryFiles } from "../foundry.ts";
import { diagnosticRows, filterRows, totals } from "./diagnostics.ts";

// Expected answers: the slice A contract on issue #94 (rules and the nine rows the owner pasted on 2026-12-23), plus hand arithmetic.
const mk = (severity: "error" | "warning", file: string, line: number, col: number, message: string, doc = "Part/a", path = "metadata.name", text = "a"): Diagnostic =>
  ({ severity, span: { file, line, col, endLine: line, endCol: col + 1 }, doc, path, text, message });

describe("diagnosticRows", () => {
  it("returns an empty list for no diagnostics", () => {
    expect(diagnosticRows([])).toEqual([]);
  });

  it("maps every field: file/line/col from span, id from format, doc split at the first slash", () => {
    const d = mk("warning", "parts/x.yaml", 7, 19, "unused", "Part/serif", "metadata.name", "serif");
    const [r] = diagnosticRows([d]);
    expect(r).toEqual({
      id: format(d), severity: "warning", file: "parts/x.yaml", line: 7, col: 19,
      doc: "Part/serif", kind: "Part", name: "serif", path: "metadata.name", text: "serif", message: "unused",
    });
  });

  it("splits doc only at the first slash", () => {
    const [r] = diagnosticRows([mk("error", "f.yaml", 1, 1, "m", "Glyph/a/b")]);
    expect(r.kind).toBe("Glyph");
    expect(r.name).toBe("a/b");
  });

  it("gives empty kind and name for an empty doc", () => {
    const [r] = diagnosticRows([mk("error", "f.yaml", 1, 1, "m", "")]);
    expect(r.doc).toBe("");
    expect(r.kind).toBe("");
    expect(r.name).toBe("");
  });

  it("lists errors before warnings, even when the warning's file sorts first", () => {
    const rows = diagnosticRows([mk("warning", "a.yaml", 1, 1, "w"), mk("error", "z.yaml", 9, 9, "e")]);
    expect(rows.map((r) => r.severity)).toEqual(["error", "warning"]);
  });

  it("orders by file (code-unit order), then line, then col, then message", () => {
    const rows = diagnosticRows([
      mk("warning", "b.yaml", 1, 1, "x"),
      mk("warning", "a.yaml", 2, 5, "x"),
      mk("warning", "a.yaml", 2, 5, "b"),
      mk("warning", "a.yaml", 2, 1, "z"),
      mk("warning", "a.yaml", 1, 9, "z"),
      mk("warning", "B.yaml", 1, 1, "x"),
    ]);
    expect(rows.map((r) => `${r.file}:${r.line}:${r.col}:${r.message}`)).toEqual([
      "B.yaml:1:1:x",           // uppercase B (66) sorts before lowercase a (97): code units, not locale
      "a.yaml:1:9:z",
      "a.yaml:2:1:z",
      "a.yaml:2:5:b",
      "a.yaml:2:5:x",
      "b.yaml:1:1:x",
    ]);
  });

  it("compares line and col as numbers, not text (9 before 10)", () => {
    const rows = diagnosticRows([mk("warning", "a.yaml", 10, 1, "m"), mk("warning", "a.yaml", 9, 1, "m"), mk("warning", "a.yaml", 9, 10, "m"), mk("warning", "a.yaml", 9, 2, "m")]);
    expect(rows.map((r) => [r.line, r.col])).toEqual([[9, 1], [9, 2], [9, 10], [10, 1]]);
  });

  it("is deterministic whatever the input order", () => {
    const ds = [
      mk("warning", "b.yaml", 1, 1, "x", "Part/b"),
      mk("error", "a.yaml", 3, 1, "y", "Part/c"),
      mk("warning", "a.yaml", 2, 5, "b", "Part/d"),
      mk("error", "a.yaml", 3, 1, "x", "Part/e"),
      mk("warning", "a.yaml", 2, 5, "a", "Part/f"),
    ];
    const want = diagnosticRows(ds);
    expect(diagnosticRows([...ds].reverse())).toEqual(want);
    expect(diagnosticRows([ds[2], ds[4], ds[0], ds[3], ds[1]])).toEqual(want);
  });

  it("lists a diagnostic with an identical id once", () => {
    const d = mk("warning", "a.yaml", 1, 1, "same");
    const rows = diagnosticRows([d, { ...d, span: { ...d.span } }, mk("warning", "a.yaml", 1, 1, "other")]);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
  });

  it("keeps diagnostics that differ in message or path as separate rows", () => {
    const rows = diagnosticRows([mk("warning", "a.yaml", 1, 1, "m1"), mk("warning", "a.yaml", 1, 1, "m2"), mk("warning", "a.yaml", 1, 1, "m1", "Part/a", "other.path")]);
    expect(rows).toHaveLength(3);
  });

  it("does not modify its input", () => {
    const ds = [mk("warning", "b.yaml", 1, 1, "x"), mk("error", "a.yaml", 1, 1, "y")];
    const copy = JSON.parse(JSON.stringify(ds));
    diagnosticRows(ds);
    expect(ds).toEqual(copy);
  });
});

const sample = () => diagnosticRows([
  mk("error", "parts/ends.yaml", 3, 1, "Broken shape", "Part/serif", "spec.tokens.stem", "12"),
  mk("warning", "flavors/soft.yaml", 4, 19, "Flavor is in no Font", "Flavor/soft", "metadata.name", "soft"),
  mk("warning", "parts/ends.yaml", 7, 19, "Part is unused", "Part/serif", "metadata.name", "serif"),
  mk("warning", "parts/strokes.yaml", 69, 19, "Part is unused", "Part/spine", "metadata.name", "spine"),
]);

describe("filterRows", () => {
  it("returns every row for no criteria, for an empty query and for a whitespace-only query", () => {
    const rows = sample();
    expect(filterRows(rows, {})).toEqual(rows);
    expect(filterRows(rows, { query: "" })).toEqual(rows);
    expect(filterRows(rows, { query: "  \t " })).toEqual(rows);
    expect(filterRows(rows, { severity: "all", kind: "" })).toEqual(rows);
  });

  it("filters by severity", () => {
    const rows = sample();
    expect(filterRows(rows, { severity: "error" }).map((r) => r.severity)).toEqual(["error"]);
    expect(filterRows(rows, { severity: "warning" })).toHaveLength(3);
    expect(filterRows(rows, { severity: "all" })).toHaveLength(4);
  });

  it("filters by kind, exactly", () => {
    const rows = sample();
    expect(filterRows(rows, { kind: "Flavor" }).map((r) => r.name)).toEqual(["soft"]);
    expect(filterRows(rows, { kind: "Part" })).toHaveLength(3);
    expect(filterRows(rows, { kind: "Font" })).toEqual([]);
  });

  it("matches kind case-sensitively", () => {
    expect(filterRows(sample(), { kind: "flavor" })).toEqual([]);
  });

  it("matches the query case-insensitively over file, doc, path, text and message", () => {
    const rows = sample();
    expect(filterRows(rows, { query: "SOFT.YAML" }).map((r) => r.name)).toEqual(["soft"]);        // file
    expect(filterRows(rows, { query: "part/spine" }).map((r) => r.name)).toEqual(["spine"]);      // doc
    expect(filterRows(rows, { query: "Tokens.Stem" }).map((r) => r.severity)).toEqual(["error"]); // path
    expect(filterRows(rows, { query: "12" }).map((r) => r.severity)).toEqual(["error"]);          // text
    expect(filterRows(rows, { query: "no font" }).map((r) => r.name)).toEqual(["soft"]);          // message
  });

  it("matches a substring, and trims nothing but requires the whole query to match", () => {
    const rows = sample();
    expect(filterRows(rows, { query: "unus" })).toHaveLength(2);
    expect(filterRows(rows, { query: "zzz-nothing" })).toEqual([]);
  });

  it("does not match on fields outside the five (severity, kind, name alone)", () => {
    const rows = diagnosticRows([mk("warning", "a.yaml", 1, 1, "m", "Part/a", "p", "t")]);
    expect(filterRows(rows, { query: "warning" })).toEqual([]);
  });

  it("combines severity, kind and query, and keeps the input order", () => {
    const rows = sample();
    expect(filterRows(rows, { severity: "warning", kind: "Part", query: "parts/" }).map((r) => r.name)).toEqual(["serif", "spine"]);
    const reversed = [...rows].reverse();
    expect(filterRows(reversed, { severity: "warning" })).toEqual(reversed.filter((r) => r.severity === "warning"));
  });
});

describe("totals", () => {
  it("counts errors, warnings and total", () => {
    expect(totals([])).toEqual({ errors: 0, warnings: 0, total: 0 });
    expect(totals(sample())).toEqual({ errors: 1, warnings: 3, total: 4 });
  });
});

describe("the bundled foundry (owner's pasted output, 2026-12-23)", () => {
  const diags = (): Diagnostic[] => {
    const loaded = load(foundryFiles(), parse(schemaText));
    return [...loaded.diagnostics, ...bindAll(loaded.project).diagnostics];
  };

  it("gives the nine rows in the contract's order, all warnings", () => {
    const rows = diagnosticRows(diags());
    expect(rows.map((r) => [r.file, r.line, r.col, r.doc, r.severity])).toEqual([
      ["flavors/soft.yaml", 4, 19, "Flavor/soft", "warning"],
      ["parts/ends.yaml", 7, 19, "Part/serif", "warning"],
      ["parts/ends.yaml", 34, 19, "Part/finial", "warning"],
      ["parts/ends.yaml", 51, 19, "Part/ear", "warning"],
      ["parts/ends.yaml", 66, 19, "Part/spur", "warning"],
      ["parts/ends.yaml", 84, 19, "Part/tail", "warning"],
      ["parts/parts.yaml", 114, 19, "Part/terminal", "warning"],
      ["parts/strokes.yaml", 69, 19, "Part/spine", "warning"],
      ["parts/strokes.yaml", 111, 19, "Part/link", "warning"],
    ]);
    expect(totals(rows)).toEqual({ errors: 0, warnings: 9, total: 9 });
  });

  it("filters as the contract says: serif 1, PARTS/ENDS 5, errors 0, Flavor 1", () => {
    const rows = diagnosticRows(diags());
    expect(filterRows(rows, { query: "serif" }).map((r) => r.doc)).toEqual(["Part/serif"]);
    expect(filterRows(rows, { query: "PARTS/ENDS" })).toHaveLength(5);
    expect(filterRows(rows, { severity: "error" })).toHaveLength(0);
    expect(filterRows(rows, { kind: "Flavor" })).toHaveLength(1);
  });
});