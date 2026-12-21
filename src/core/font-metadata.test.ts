// Independent tests for issue #41: optional Font metadata fields written to UFO fontinfo.plist.
// Contract: issue #41, comment "Contract (arbiter)". External references: the UFO 3 fontinfo.plist key names
// (copyright, trademark, openTypeNameDescription, openTypeNameDesigner, openTypeNameDesignerURL, openTypeNameManufacturer,
// openTypeNameLicense, openTypeNameLicenseURL, openTypeOS2VendorID), plist XML escaping, and SPEC.md section 9.
// Written without reading any implementation. The base document is foundry/fonts/first-slice.yaml (4 masters, no vendorId),
// so its fontinfo today holds 10 keys (the 11 of SPEC section 9 minus openTypeOS2VendorID).
// The stage at which an error appears (schema, bind or export) is not part of the contract, so errors are collected from every
// stage that runs and only their content is checked.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import * as raw from "./index.ts";

interface Diag { severity: "error" | "warning"; span: { file: string }; doc: string; path: string; text: string; message: string }
type F = { path: string; text: string };
interface Core {
  load(files: F[], schema: unknown): { project?: any; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  buildFont(bound: unknown): { built?: unknown; diagnostics: Diag[] };
  exportFont(bound: unknown, built: unknown): { files: F[]; diagnostics: Diag[] };
  format(d: Diag): string;
}
const core = raw as unknown as Core;

const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));
const readDir = (d: string): F[] => {
  const names = readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort();
  if (names.length === 0) throw new Error(`vacuous: directory ${d} is empty`);
  return names.map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") }));
};
const SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap(readDir);
const FONT_PATH = "fonts/first-slice.yaml";
const FONT_TEXT = SAMPLE.find((f) => f.path === FONT_PATH)!.text;
const ANCHOR = "  upm: 1000";
assert.ok(FONT_TEXT.includes(ANCHOR), "the base Font has the anchor line");
const MASTERS = ["regular", "bold", "condensed", "bold-condensed"];

/** The Font with extra spec lines inserted before `upm`. */
const withLines = (lines: string) => FONT_TEXT.replace(ANCHOR, `${lines}${ANCHOR}`);

/** load, bind, buildFont, exportFont of first-slice with the Font text replaced; every diagnostic of every stage that ran. */
function run(fontText: string): { files: Map<string, string>; diagnostics: Diag[]; errors: Diag[] } {
  const files = SAMPLE.map((f) => (f.path === FONT_PATH ? { path: f.path, text: fontText } : f));
  const diagnostics: Diag[] = [];
  const out = new Map<string, string>();
  const l = core.load(files, SCHEMA);
  diagnostics.push(...l.diagnostics);
  if (l.project) {
    const b = core.bind(l.project, "first-slice");
    diagnostics.push(...b.diagnostics);
    if (b.bound) {
      const built = core.buildFont(b.bound);
      diagnostics.push(...built.diagnostics);
      if (built.built) {
        const e = core.exportFont(b.bound, built.built);
        diagnostics.push(...e.diagnostics);
        for (const f of e.files) out.set(f.path, f.text);
      }
    }
  }
  return { files: out, diagnostics, errors: diagnostics.filter((d) => d.severity === "error") };
}
const show = (ds: Diag[]) => ds.map((d) => core.format(d)).join("\n");
function ok(fontText: string) {
  const r = run(fontText);
  assert.deepEqual(r.errors, [], `must export cleanly:\n${show(r.errors)}`);
  assert.ok(r.files.size > 0, "files were exported");
  return r.files;
}

// fontinfo.plist reader: ordered [key, value] pairs. Values are strings (decoded) or numbers (integer elements).
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function unescapeXml(s: string): string {
  assert.ok(!/&(?!(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9A-Fa-f]+);)/.test(s), `bare & in ${s}`);
  return s.replace(/&(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9A-Fa-f]+);/g, (_m, e: string) =>
    ENT[e] ?? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)));
}
function pairs(plist: string): [string, string | number][] {
  const body = plist.slice(plist.indexOf("<dict>") + 6, plist.lastIndexOf("</dict>"));
  const out: [string, string | number][] = [];
  const re = /<key>([^<]*)<\/key>\s*(?:<string>([^<]*)<\/string>|<string\s*\/>|<integer>(-?[0-9]+)<\/integer>|<real>[^<]*<\/real>)/g;
  let m: RegExpExecArray | null, pos = 0;
  while ((m = re.exec(body))) {
    assert.ok(body.slice(pos, m.index).trim() === "", `unparsed text in fontinfo: ${body.slice(pos, m.index)}`);
    pos = re.lastIndex;
    out.push([m[1]!, m[3] !== undefined ? Number(m[3]) : unescapeXml(m[2] ?? "")]);
  }
  assert.equal(body.slice(pos).trim(), "", "trailing unparsed text in fontinfo");
  assert.ok(out.length > 0, "fontinfo has keys");
  return out;
}
const infoText = (files: Map<string, string>, master: string) => {
  const t = files.get(`ufo/${master}.ufo/fontinfo.plist`);
  assert.ok(t !== undefined, `ufo/${master}.ufo/fontinfo.plist exists`);
  return t!;
};
const infoOf = (files: Map<string, string>, master: string) => Object.fromEntries(pairs(infoText(files, master)));

const BASE_KEYS = ["ascender", "capHeight", "descender", "familyName", "openTypeHheaLineGap", "styleName", "unitsPerEm", "versionMajor", "versionMinor", "xHeight"];
const FIELDS: [field: string, key: string, value: string][] = [
  ["copyright", "copyright", "Copyright 2026 Example Foundry"],
  ["trademark", "trademark", "Example is a trademark of Example Foundry"],
  ["description", "openTypeNameDescription", "A test face for the metadata fields"],
  ["designer", "openTypeNameDesigner", "Ada Example"],
  ["designerUrl", "openTypeNameDesignerURL", "https://example.test/ada"],
  ["manufacturer", "openTypeNameManufacturer", "Example Foundry"],
  ["license", "openTypeNameLicense", "SIL Open Font License 1.1"],
  ["licenseUrl", "openTypeNameLicenseURL", "https://example.test/license"],
  ["vendorId", "openTypeOS2VendorID", "EXMP"],
];
const q = (s: string) => JSON.stringify(s);
const lineFor = (field: string, value: string) => `  ${field}: ${q(value)}\n`;

// ---------------------------------------------------------------- absent fields write nothing
test("a Font without metadata: fontinfo holds exactly the base keys (no vendorId either), sorted, in every master", () => {
  const files = ok(FONT_TEXT);
  for (const m of MASTERS) {
    const keys = pairs(infoText(files, m)).map(([k]) => k);
    assert.deepEqual(keys, BASE_KEYS, m);
    assert.deepEqual([...keys], [...keys].sort(), `keys sorted in ${m}`);
  }
});

test("metadata fields change only fontinfo.plist: every other exported file is byte-identical to the export without them", () => {
  const base = ok(FONT_TEXT);
  const meta = ok(withLines(FIELDS.map(([f, , v]) => lineFor(f, v)).join("")));
  assert.deepEqual([...meta.keys()], [...base.keys()], "same file set in the same order");
  for (const [p, t] of base) {
    if (p.endsWith("/fontinfo.plist")) assert.notEqual(meta.get(p), t, `${p} must change`);
    else assert.equal(meta.get(p), t, `${p} must not change`);
  }
});

test("a Font with only a valid vendorId only adds openTypeOS2VendorID to the base keys", () => {
  const files = ok(withLines(lineFor("vendorId", "EXMP")));
  const keys = pairs(infoText(files, "regular")).map(([k]) => k);
  assert.deepEqual(keys, [...BASE_KEYS, "openTypeOS2VendorID"].sort());
});

// ---------------------------------------------------------------- each field maps to its key
for (const [field, key, value] of FIELDS) {
  test(`${field} is written as fontinfo key ${key}, in every master, as a string`, () => {
    const files = ok(withLines(lineFor(field, value)));
    for (const m of MASTERS) {
      const info = infoOf(files, m);
      assert.equal(info[key], value, `${m}: ${key}`);
      assert.deepEqual(Object.keys(info).sort(), [...BASE_KEYS, key].sort(), `${m}: only ${key} was added`);
    }
  });
}

test("all nine fields together: every key present with its value, keys sorted, base keys unchanged, same in all masters", () => {
  const base = infoOf(ok(FONT_TEXT), "regular");
  const files = ok(withLines(FIELDS.map(([f, , v]) => lineFor(f, v)).join("")));
  for (const m of MASTERS) {
    const ps = pairs(infoText(files, m));
    const keys = ps.map(([k]) => k);
    assert.deepEqual(keys, [...keys].sort(), `sorted in ${m}`);
    assert.equal(new Set(keys).size, keys.length, "no duplicate keys");
    const info = Object.fromEntries(ps);
    for (const [, key, value] of FIELDS) assert.equal(info[key], value, `${m}: ${key}`);
    assert.equal(keys.length, BASE_KEYS.length + FIELDS.length);
    assert.equal(info.familyName, base.familyName);
    assert.equal(info.unitsPerEm, base.unitsPerEm);
  }
  // the nine values are identical across masters
  const pick = (m: string) => FIELDS.map(([, key]) => infoOf(files, m)[key]);
  for (const m of MASTERS) assert.deepEqual(pick(m), pick("regular"), m);
});

test("vendorId may contain spaces and any printable ASCII (0x20 to 0x7E): ' A~ ' is accepted and written verbatim", () => {
  const files = ok(withLines(lineFor("vendorId", " A~ ")));
  assert.equal(infoOf(files, "regular").openTypeOS2VendorID, " A~ ");
});

test("the other fields may be non-ASCII text (only vendorId is restricted)", () => {
  const files = ok(withLines(lineFor("designer", "Zo\u00eb \u00c5ngstr\u00f6m \u2603")));
  assert.equal(infoOf(files, "regular").openTypeNameDesigner, "Zo\u00eb \u00c5ngstr\u00f6m \u2603");
});

// ---------------------------------------------------------------- XML escaping
test("text is XML-escaped in the plist: & < > and quotes round-trip, and no raw & or < from the text appears", () => {
  const value = `A & B <i>c</i> "q" 'z' &amp; 1 < 2 > 0`;
  const files = ok(withLines(lineFor("copyright", value) + lineFor("description", "R&D <draft>")));
  for (const m of MASTERS) {
    const t = infoText(files, m);
    const info = infoOf(files, m);
    assert.equal(info.copyright, value);
    assert.equal(info.openTypeNameDescription, "R&D <draft>");
    assert.ok(t.includes("A &amp; B &lt;i"), "& and < are escaped as entities");
    assert.ok(!t.includes("<i>"), "no raw markup from the text");
    assert.ok(!t.includes("R&D"), "no raw ampersand from the text");
    assert.ok(t.includes("&amp;amp;"), "an existing entity-looking text is escaped again");
    // the file is still the same well-formed shape: tags balance
    assert.equal((t.match(/<key>/g) ?? []).length, (t.match(/<\/key>/g) ?? []).length);
    assert.equal((t.match(/<string>/g) ?? []).length, (t.match(/<\/string>/g) ?? []).length);
  }
});

test("metadata text is escaped the same way as the existing family name (the family name still round-trips)", () => {
  const files = ok(withLines(lineFor("manufacturer", "Tom & Jerry's <Fonts>")));
  const info = infoOf(files, "regular");
  assert.equal(info.openTypeNameManufacturer, "Tom & Jerry's <Fonts>");
  assert.equal(info.familyName, "First Slice");
});

// ---------------------------------------------------------------- determinism
test("determinism: two runs on the same input give byte-identical files, with and without metadata", () => {
  for (const text of [FONT_TEXT, withLines(FIELDS.map(([f, , v]) => lineFor(f, v)).join(""))]) {
    const a = ok(text), b = ok(text);
    assert.deepEqual([...a.entries()], [...b.entries()]);
  }
});

test("the order of the metadata lines in the source does not change the output", () => {
  const lines = FIELDS.map(([f, , v]) => lineFor(f, v));
  const a = ok(withLines(lines.join("")));
  const b = ok(withLines([...lines].reverse().join("")));
  assert.deepEqual([...a.entries()], [...b.entries()]);
});

// ---------------------------------------------------------------- must-fail cases (fixtures/font-metadata-invalid.yaml)
interface Case { replace: string; by: string; names: string[] }
const CASES = parse(readFileSync(join(ROOT, "fixtures/font-metadata-invalid.yaml"), "utf8")) as Case[];
assert.ok(Array.isArray(CASES) && CASES.length >= 13, "fixtures/font-metadata-invalid.yaml has its cases (not vacuous)");

CASES.forEach((c, i) => {
  test(`font-metadata-invalid.yaml #${i + 1}: error names ${FONT_PATH}, Font/first-slice and ${c.names.join(", ")}; nothing is exported`, () => {
    assert.ok(FONT_TEXT.includes(c.replace), `the case's replace text exists in ${FONT_PATH}`);
    const r = run(FONT_TEXT.replace(c.replace, c.by));
    assert.ok(r.errors.length > 0, "an error is reported");
    assert.equal(r.files.size, 0, "no files are exported on error");
    const lines = r.errors.map((d) => core.format(d));
    const hit = r.errors.filter((d, k) => d.span.file === FONT_PATH && d.doc === "Font/first-slice" && c.names.every((n) => lines[k]!.includes(n)));
    assert.ok(hit.length > 0, `an error with file ${FONT_PATH}, document Font/first-slice and ${JSON.stringify(c.names)} in its text; got:\n${lines.join("\n")}`);
  });
});

test("every problem is reported together: bad vendorId, empty license and empty copyright give three distinct errors", () => {
  const r = run(withLines(`  vendorId: "ABC"\n  license: ""\n  copyright: ""\n`));
  assert.equal(r.files.size, 0);
  const text = show(r.errors);
  for (const n of ["vendorId", "license", "copyright"]) assert.ok(text.includes(n), `${n} reported:\n${text}`);
  const forFont = r.errors.filter((d) => d.span.file === FONT_PATH && d.doc === "Font/first-slice");
  assert.ok(forFont.length >= 3, `at least three errors on the Font, got ${forFont.length}:\n${text}`);
});

test("an empty-string error does not blame a field that is fine: a valid designer next to an empty license is not named", () => {
  const r = run(withLines(`  designer: "Ada Example"\n  license: ""\n`));
  assert.ok(r.errors.length > 0);
  const text = show(r.errors);
  assert.ok(text.includes("license"));
  assert.ok(!text.includes("Ada Example"), `the valid designer value is not reported:\n${text}`);
});

test("an unknown Font field is a schema error naming the field and the file, and nothing is exported", () => {
  const files = SAMPLE.map((f) => (f.path === FONT_PATH ? { path: f.path, text: withLines(`  colour: "red"\n`) } : f));
  const l = core.load(files, SCHEMA);
  const errs = l.diagnostics.filter((d) => d.severity === "error");
  assert.ok(errs.length > 0, "load reports an error");
  const text = show(errs);
  assert.ok(text.includes("colour"), text);
  assert.ok(errs.some((d) => d.span.file === FONT_PATH), `an error is in ${FONT_PATH}:\n${text}`);
  assert.equal(run(withLines(`  colour: "red"\n`)).files.size, 0);
});

test("a near-miss spelling of a metadata field (designerURL, vendorID) is still an unknown field", () => {
  for (const f of ["designerURL", "vendorID", "licenceUrl"]) {
    const r = run(withLines(`  ${f}: "x"\n`));
    assert.ok(r.errors.length > 0, `${f} must be rejected`);
    assert.ok(show(r.errors).includes(f), `${f} is named`);
    assert.equal(r.files.size, 0);
  }
});
