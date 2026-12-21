// Writes one proof SVG per master: place and expand every glyph, read the guide tokens from the master's merged
// tokens, and draw. Usage: tsx tools/proof.ts [foundry-dir] [outdir]
// Defaults: foundry, and build/<font-name>/proof (font-name is the Font document's metadata.name). An explicit outdir
// gets <master>.svg directly inside it. Exit code 0 on success; 1 with located diagnostics and nothing written.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { bindAll, expand, format, load, place, renderProof, resolveGlyph, type Diagnostic, type ProofGlyph } from "../src/core/index.ts";
import { DEFAULT_FOUNDRY, readFoundry } from "./foundry.ts";

const schema = parse(readFileSync(new URL("../schema/typemason.v1alpha1.schema.yaml", import.meta.url), "utf8"));
const loaded = load(readFoundry(process.argv[2] ?? DEFAULT_FOUNDRY), schema);
const bound = bindAll(loaded.project);

const problems: string[] = [];
const seen = new Set<string>();
for (const d of [...loaded.diagnostics, ...bound.diagnostics] as Diagnostic[]) {
  const k = format(d);
  if (d.severity === "error" && !seen.has(k)) { seen.add(k); problems.push(k); }
}

const files: { path: string; svg: string }[] = [];
if (problems.length === 0) {
  for (const { font, bound: b } of bound.results) {
    if (!b) continue;
    const fontDoc = b.docs[`Font/${font}`]!;
    const dir = process.argv[3] ? resolve(process.argv[3]) : resolve("build", font, "proof");
    for (const m of fontDoc.spec.masters as { name: string }[]) {
      const where = `${fontDoc.file}: font ${font}, master ${m.name}`;
      const glyphs: ProofGlyph[] = [];
      for (const g of fontDoc.spec.glyphs as string[]) {
        const p = place(b, g, m.name);
        const e = p.skeleton ? expand(p.skeleton) : undefined;
        for (const d of [...p.diagnostics, ...(e?.diagnostics ?? [])]) if (d.severity === "error") problems.push(format(d));
        if (!e?.outline) continue;
        const pts = e.outline.contours.flatMap((c) => [c.start, ...c.segments.map((s) => s.to)]);
        glyphs.push({ name: g, advance: pts.length ? Math.max(...pts.map((q) => q[0])) : 0, outline: e.outline }); // advance is the rightmost x until M3 spacing
      }
      const first = fontDoc.spec.glyphs[0] as string;
      const r = resolveGlyph(b, first, m.name);
      for (const d of r.diagnostics) if (d.severity === "error") problems.push(format(d));
      const t = r.values?.tokens;
      if (!t) continue;
      const need = ["x_height", "cap_height", "ascender", "descender", "overshoot"];
      const missing = need.filter((k) => !t[k]);
      if (missing.length) { problems.push(`${where}: missing token(s) ${missing.join(", ")}; the proof draws guide lines from them`); continue; }
      const svg = renderProof({
        master: m.name, upm: b.upm,
        guides: { xHeight: t.x_height!.v, capHeight: t.cap_height!.v, ascender: t.ascender!.v, descender: t.descender!.v, overshoot: t.overshoot!.v },
        glyphs,
      });
      files.push({ path: join(dir, `${m.name}.svg`), svg });
    }
  }
}

if (problems.length) { console.error([...new Set(problems)].join("\n")); console.error(`\n${new Set(problems).size} problem(s)`); process.exit(1); }
for (const f of files) { mkdirSync(resolve(f.path, ".."), { recursive: true }); writeFileSync(f.path, f.svg); console.log(f.path); }
