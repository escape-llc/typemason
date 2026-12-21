// exportFont: the second renderer over the model (SPEC section 9). A pure function from a Built to text files:
// one UFO 3 folder per master and one designspace (format 4.1) for the Font. No geometry decisions are made here.
// Paths are relative to the Font's output folder (`<build>/<font>/`). Output is sorted, indented with fixed whitespace and byte-identical for the same input.
import type { Built, Diagnostic, Point, Spaced } from "./contracts.ts";
import { assertBound, type Bound } from "./bound.ts";
import { merge } from "./merge.ts";
import { resolve } from "./resolve.ts";
import { error, src } from "./project.ts";

export type OutFile = { path: string; text: string };

// ---------------------------------------------------------------- text helpers
const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const escText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string) => escText(s).replace(/"/g, "&quot;");
const num = (n: number) => String(n === 0 ? 0 : n); // no negative zero
const round = (x: number): number => { const r = Math.floor(x + 0.5); return r === 0 ? 0 : r; }; // half up, like space

// ---------------------------------------------------------------- a small deterministic plist writer
type PV = string | number | PV[] | { [k: string]: PV };
const TAB = "\t";
/** Optional Font spec fields written to fontinfo.plist (SPEC section 9): Font field, UFO fontinfo key. */
const METADATA_KEYS: [string, string][] = [
  ["copyright", "copyright"], ["trademark", "trademark"], ["description", "openTypeNameDescription"],
  ["designer", "openTypeNameDesigner"], ["designerUrl", "openTypeNameDesignerURL"], ["manufacturer", "openTypeNameManufacturer"],
  ["license", "openTypeNameLicense"], ["licenseUrl", "openTypeNameLicenseURL"],
];
function plistValue(v: PV, depth: number): string {
  const pad = TAB.repeat(depth);
  if (typeof v === "string") return `${pad}<string>${escText(v)}</string>\n`;
  if (typeof v === "number") return `${pad}<integer>${num(v)}</integer>\n`;
  if (Array.isArray(v)) return `${pad}<array>\n${v.map((x) => plistValue(x, depth + 1)).join("")}${pad}</array>\n`;
  const body = Object.keys(v).sort(byCode).map((k) => `${pad}${TAB}<key>${escText(k)}</key>\n${plistValue(v[k]!, depth + 1)}`).join("");
  return `${pad}<dict>\n${body}${pad}</dict>\n`;
}
const plist = (v: PV): string =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${plistValue(v, 0)}</plist>\n`;

// ---------------------------------------------------------------- UFO 3 glyph file names (userNameToFileName of the reference implementation)
const ILLEGAL = new Set('"*+/:<>?[\\]|'.split(""));
const RESERVED = new Set(["con", "prn", "aux", "nul", "clock$", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((i) => [`com${i}`, `lpt${i}`])]);
export function glifFileName(name: string): string {
  let out = "";
  for (const c of name) {
    const code = c.codePointAt(0)!;
    if (code < 32 || code === 127 || ILLEGAL.has(c)) out += "_";
    else if (c !== c.toLowerCase()) out += c + "_";
    else out += c;
  }
  if (out.startsWith(".")) out = "_" + out.slice(1);
  out = out.split(".").map((p) => (RESERVED.has(p.toLowerCase()) ? "_" + p : p)).join(".");
  return out + ".glif";
}

// ---------------------------------------------------------------- glif (format 2)
const I1 = "  ";
function glif(g: Spaced, unicodes: string[]): string {
  const pt = (p: Point, type: string) => `${I1.repeat(3)}<point x="${num(p[0])}" y="${num(p[1])}" type="${type}"/>\n`;
  const lines = [`<?xml version="1.0" encoding="UTF-8"?>\n<glyph name="${escAttr(g.glyph)}" format="2">\n`, `${I1}<advance width="${num(g.advance)}"/>\n`];
  for (const u of unicodes) lines.push(`${I1}<unicode hex="${u}"/>\n`);
  for (const name of Object.keys(g.anchors).sort(byCode)) {
    const a = g.anchors[name]!;
    lines.push(`${I1}<anchor x="${num(a[0])}" y="${num(a[1])}" name="${escAttr(name)}"/>\n`);
  }
  if (g.contours.length) {
    lines.push(`${I1}<outline>\n`);
    for (const c of g.contours) {
      lines.push(`${I1.repeat(2)}<contour>\n`);
      for (const s of c.segments) {
        if (s.type === "line") lines.push(pt(s.to, "line"));
        else lines.push(pt(s.c1, "offcurve"), pt(s.c2, "offcurve"), pt(s.to, "curve"));
      }
      lines.push(`${I1.repeat(2)}</contour>\n`);
    }
    lines.push(`${I1}</outline>\n`);
  }
  lines.push("</glyph>\n");
  return lines.join("");
}
const unicodeHex = (u: string): string => u.replace(/^U\+/i, "").toUpperCase().padStart(4, "0");

// ---------------------------------------------------------------- the export
export function exportFont(bound: Bound, built: Built): { files: OutFile[]; diagnostics: Diagnostic[] } {
  const b = assertBound(bound);
  const font = b.docs[`Font/${b.font}`]!;
  const spec = font.spec;
  const diagnostics: Diagnostic[] = [];
  const fail = (path: string, message: string) => diagnostics.push(error(src(font, path), message));
  const glyphNames: string[] = spec.glyphs;
  const masters: { name: string; location: Record<string, number> }[] = spec.masters;
  const axes: { tag: string; name: string; min: number; default: number; max: number }[] = spec.axes ?? [];

  // version: "MAJOR.MINOR" with a three digit minor ("0.001" is 0 and 1).
  let major = 0, minor = 0;
  const vm = /^(\d+)\.(\d{3})$/.exec(String(spec.version));
  if (vm) { major = Number(vm[1]); minor = Number(vm[2]); }
  else fail("spec.version", `version ${JSON.stringify(String(spec.version))} is not MAJOR.MINOR with a three digit minor; expected a value like "0.001"`);

  // glif file names: one per glyph, no two the same (compared ignoring case, as the UFO specification requires for file systems).
  const files = new Map<string, string>();
  const fileOf = new Map<string, string>();
  glyphNames.forEach((g, i) => {
    const f = glifFileName(g);
    const key = f.toLowerCase();
    const other = files.get(key);
    if (other !== undefined) fail(`spec.glyphs[${i}]`, `glyph ${JSON.stringify(g)} and glyph ${JSON.stringify(other)} both need the file name ${JSON.stringify(f)} (glyphs/*.glif); expected distinct glyph file names`);
    else files.set(key, g);
    fileOf.set(g, f);
  });

  const out: OutFile[] = [];
  for (const m of masters) {
    const bm = built.masters.find((x) => x.name === m.name);
    if (!bm) { fail("spec.masters", `master ${JSON.stringify(m.name)} is not in the Built; expected every master of the Font`); continue; }
    const byGlyph = new Map(bm.glyphs.map((g) => [g.glyph, g]));
    for (const g of glyphNames) if (!byGlyph.has(g)) fail("spec.glyphs", `glyph ${JSON.stringify(g)} is listed by the Font but missing from master ${JSON.stringify(m.name)} of the Built`);
    for (const g of byGlyph.keys()) if (!glyphNames.includes(g)) fail("spec.glyphs", `glyph ${JSON.stringify(g)} is in master ${JSON.stringify(m.name)} of the Built but not listed by the Font`);

    // fontinfo from the master's merged tokens
    const info: { [k: string]: PV } = { familyName: String(spec.family), styleName: m.name, unitsPerEm: b.upm, versionMajor: major, versionMinor: minor };
    if (spec.vendorId !== undefined) info.openTypeOS2VendorID = String(spec.vendorId);
    for (const [field, key] of METADATA_KEYS) if (spec[field] !== undefined) info[key] = String(spec[field]);
    const mg = merge(b, glyphNames[0]!, m.name);
    const rs = mg.merged ? resolve(b, mg.merged) : undefined;
    diagnostics.push(...(rs ? [] : mg.diagnostics));
    const t = rs?.values?.tokens;
    if (t) {
      for (const [token, key, required] of [["ascender", "ascender", true], ["descender", "descender", true], ["x_height", "xHeight", true], ["cap_height", "capHeight", true], ["line_gap", "openTypeHheaLineGap", false]] as const) {
        const v = t[token];
        if (v) info[key] = round(v.v);
        else if (required) fail(`spec.masters`, `master ${JSON.stringify(m.name)} has no token ${token}; expected ascender, descender, x_height and cap_height`);
      }
    }

    const base = `ufo/${m.name}.ufo/`;
    const contents: { [k: string]: PV } = {};
    for (const g of glyphNames) {
      const sp = byGlyph.get(g);
      if (!sp) continue;
      const gdoc = b.docs[`Glyph/${g}`];
      const unicodes: string[] = ((gdoc?.spec.unicodes as string[] | undefined) ?? []).map(unicodeHex);
      contents[g] = fileOf.get(g)!;
      out.push({ path: `${base}glyphs/${fileOf.get(g)!}`, text: glif(sp, unicodes) });
    }
    out.push(
      { path: `${base}metainfo.plist`, text: plist({ creator: "typemason", formatVersion: 3 }) },
      { path: `${base}fontinfo.plist`, text: plist(info) },
      { path: `${base}layercontents.plist`, text: plist([["public.default", "glyphs"]]) },
      { path: `${base}lib.plist`, text: plist({ "public.glyphOrder": glyphNames }) },
      { path: `${base}glyphs/contents.plist`, text: plist(contents) },
    );
  }

  // designspace, format 4.1
  const loc = (l: Record<string, number>, pad: string) =>
    `${pad}<location>\n${axes.map((a) => `${pad}${I1}<dimension name="${escAttr(a.name)}" xvalue="${num(l[a.tag] ?? a.default)}"/>\n`).join("")}${pad}</location>\n`;
  const family = escAttr(String(spec.family));
  const ds =
    `<?xml version="1.0" encoding="UTF-8"?>\n<designspace format="4.1">\n${I1}<axes>\n` +
    axes.map((a) => `${I1.repeat(2)}<axis tag="${escAttr(a.tag)}" name="${escAttr(a.name)}" minimum="${num(a.min)}" default="${num(a.default)}" maximum="${num(a.max)}"/>\n`).join("") +
    `${I1}</axes>\n${I1}<sources>\n` +
    masters.map((m) => `${I1.repeat(2)}<source filename="ufo/${escAttr(m.name)}.ufo" familyname="${family}" stylename="${escAttr(m.name)}">\n${loc(m.location, I1.repeat(3))}${I1.repeat(2)}</source>\n`).join("") +
    `${I1}</sources>\n${I1}<instances>\n` +
    ((spec.instances ?? []) as { name: string; location: Record<string, number> }[])
      .map((i) => `${I1.repeat(2)}<instance name="${escAttr(i.name)}" familyname="${family}" stylename="${escAttr(i.name)}">\n${loc(i.location, I1.repeat(3))}${I1.repeat(2)}</instance>\n`).join("") +
    `${I1}</instances>\n</designspace>\n`;
  out.push({ path: `${b.font}.designspace`, text: ds });

  if (diagnostics.some((d) => d.severity === "error")) return { files: [], diagnostics };
  return { files: out.sort((x, y) => byCode(x.path, y.path)), diagnostics };
}
