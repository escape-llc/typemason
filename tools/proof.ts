// The standard output is the stacked page: build/index.html lists the fonts and build/<font>/index.html stacks every
// master of one font; the per-master SVGs under build/<font>/proof/ are its supporting files. The last line printed
// is the path to open. Writes one proof SVG per master: place and expand every glyph, read the guide tokens from the master's merged
// tokens, and draw. Usage: tsx tools/proof.ts [foundry-dir] [outdir]
// Defaults: foundry, and build/<font-name>/proof for EVERY Font in the foundry (font-name is the Font document's
// metadata.name), plus build/<font-name>/index.html (all masters stacked) and build/index.html (the fonts).
// `--font <name>` renders one Font. An explicit outdir is for one Font (the named one, else the first), writes no
// index pages and gets <master>.svg directly inside it. Exit code 0 on success; 1 with located diagnostics and nothing written.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { bindAll, expand, format, load, place, renderProof, resolveGlyph, type Diagnostic, type ProofGlyph } from "../src/core/index.ts";
import { DEFAULT_FOUNDRY, readFoundry } from "./foundry.ts";

const schema = parse(readFileSync(new URL("../schema/typemason.v1alpha1.schema.yaml", import.meta.url), "utf8"));
const args = process.argv.slice(2);
const fi = args.indexOf("--font");
const onlyFont = fi >= 0 ? args[fi + 1] : undefined;
if (fi >= 0) args.splice(fi, 2);
const loaded = load(readFoundry(args[0] ?? DEFAULT_FOUNDRY), schema);
const bound = bindAll(loaded.project);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function page(title: string, body: string): string {
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>${esc(title)}</title>\n<style>body{font-family:sans-serif;margin:1.5em}img{max-width:100%;display:block;border:1px solid #ccc}small{color:#666;font-weight:normal}</style>\n</head>\n<body>\n<h1>${esc(title)}</h1>\n${body}\n</body>\n</html>\n`;
}
const problems: string[] = [];
const seen = new Set<string>();
for (const d of [...loaded.diagnostics, ...bound.diagnostics] as Diagnostic[]) {
  const k = format(d);
  if (d.severity === "error" && !seen.has(k)) { seen.add(k); problems.push(k); }
}

const files: { path: string; svg: string }[] = [];
const pages: { path: string; text: string }[] = [];
const explicitOut = args[1] !== undefined;
let fonts = bound.results.filter((r) => r.bound);
if (onlyFont !== undefined) {
  fonts = fonts.filter((r) => r.font === onlyFont);
  if (fonts.length === 0) problems.push(`--font ${onlyFont}: no such Font in the foundry (have: ${bound.results.map((r) => r.font).join(", ")})`);
} else if (explicitOut) fonts = fonts.slice(0, 1);
const built: { font: string; family: string }[] = [];
if (problems.length === 0) {
  for (const { font, bound: b } of fonts) {
    if (!b) continue;
    const fontDoc = b.docs[`Font/${font}`]!;
    const dir = explicitOut ? resolve(args[1]!) : resolve("build", font, "proof");
    const stack: string[] = [];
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
      const loc = Object.entries((m as unknown as { location: Record<string, number> }).location).map(([k, v]) => `${k} ${v}`).join(", ");
      stack.push(`<h2>${esc(m.name)} <small>${esc(loc)}</small></h2>\n<img src="proof/${esc(m.name)}.svg" alt="${esc(font)} ${esc(m.name)}">`);
    }
    if (!explicitOut) {
      const family = String(fontDoc.spec.family ?? font);
      built.push({ font, family });
      pages.push({ path: resolve("build", font, "index.html"), text: page(`${family} (${font})`, `<p><a href="../index.html">All fonts</a></p>\n${stack.join("\n")}`) });
    }
  }
  if (!explicitOut && built.length) {
    const items = built.map((f) => `<li><a href="${esc(f.font)}/index.html">${esc(f.family)}</a> <small>${esc(f.font)}</small></li>`).join("\n");
    pages.push({ path: resolve("build", "index.html"), text: page("Typemason proofs", `<ul>\n${items}\n</ul>`) });
  }
}

if (problems.length) { console.error([...new Set(problems)].join("\n")); console.error(`\n${new Set(problems).size} problem(s)`); process.exit(1); }
for (const f of files) { mkdirSync(resolve(f.path, ".."), { recursive: true }); writeFileSync(f.path, f.svg); console.log(f.path); }
for (const f of pages) { mkdirSync(resolve(f.path, ".."), { recursive: true }); writeFileSync(f.path, f.text); console.log(f.path); }
if (pages.length) console.log(`\nOpen this: ${resolve("build", "index.html")}`);
