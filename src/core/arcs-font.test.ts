// F01 (docs/LAWS.md) for the `arcs` font (issue #45): every glyph of Font `arcs` gives the same contours,
// point counts and segment types in all four masters. Same check as the one for `straight` in tools/proof-index.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { bind, expand, format, load, place } from "./index.ts";
import type { Outline } from "./contracts.ts";
import { NodeWorkspace } from "../../tools/node-workspace.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];
const BATCH_C = ["C", "G", "S", "U", "f", "t", "j", "J", "question", "parenleft", "parenright", "braceleft", "braceright", "two", "three", "five", "six", "nine", "ampersand", "at", "asciitilde"];
const shapeOf = (o: Outline) => o.contours.map((c) => `${1 + c.segments.reduce((n, s) => n + (s.type === "line" ? 1 : 3), 0)}:${c.segments.map((s) => s.type).join(",")}`);

test("F01 every glyph of the arcs font has the same structure in all four masters", async () => {
  const schema = parse(readFileSync(join(root, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
  const files = await new NodeWorkspace(root).readDocuments();
  const l = load(files, schema);
  assert.ok(l.project, l.diagnostics.map(format).join("\n"));
  const b = bind(l.project, "arcs");
  assert.ok(b.bound, "round font binds");
  const doc = parse(files.find((f) => f.path === "fonts/arcs.yaml")!.text).spec as { glyphs: string[] };
  for (const g of [".notdef", "space", "e", "v", ...BATCH_C]) assert.ok(doc.glyphs.includes(g), `${g} is listed`);
  for (const g of doc.glyphs) {
    const shapes = MASTERS.map((m) => {
      const p = place(b.bound!, g, m);
      const e = p.skeleton ? expand(p.skeleton) : undefined;
      assert.deepEqual([...p.diagnostics, ...(e?.diagnostics ?? [])].filter((d) => d.severity === "error").map(format), [], `${g} ${m}`);
      return e?.outline ? shapeOf(e.outline) : [];
    });
    for (const s of shapes.slice(1)) assert.deepEqual(s, shapes[0], `${g}: regular vs another master`);
    if (g !== "space") assert.ok(shapes[0]!.length > 0, `${g} has contours`);
  }
});
