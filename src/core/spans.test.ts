// Independent tests for issue #11, law L1 (spans point at the value) and the diagnostic format.
// Written from the issue, its rulings and the owner decisions, SPEC.md, the schema, fixtures/ and the sample YAML.
// Expected positions come from three places only: hand counts shown in comments, the `yaml` package's own
// parser and LineCounter (the oracle below, independent of the compiler), and Peggy's error location.
// Spans: 1-based, end exclusive, columns in UTF-16 units after any BOM, a CRLF is one line break.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { LineCounter, parse, parseAllDocuments, parseDocument } from "yaml";
import * as raw from "./index.ts";

// ---------------------------------------------------------------- the API as the tests expect it
interface Span { file: string; line: number; col: number; endLine: number; endCol: number }
interface Diag { severity: "error" | "warning"; span: Span; doc: string; path: string; text: string; message: string }
interface Core {
  load(files: F[], schema: unknown): { project?: object; diagnostics: Diag[] };
  bind(project: object, font: string): { bound?: object; diagnostics: Diag[] };
  bindAll(project: object): { results: { font: string; bound?: object }[]; diagnostics: Diag[] };
  resolveGlyph(bound: unknown, glyph: string, master: string): { merged?: any; values?: any; diagnostics: Diag[] };
  format(d: Diag): string;
}
const core = raw as unknown as Core;

// ---------------------------------------------------------------- helpers
type F = { path: string; text: string };
const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
const SCHEMA = parse(readFileSync(join(ROOT, "schema/typemason.v1alpha1.schema.yaml"), "utf8"));

function nonEmpty<T>(items: T[], what: string): T[] {
  if (items.length === 0) throw new Error(`vacuous: ${what} is empty`);
  return items;
}
const SAMPLE: F[] = ["parts", "filters", "glyphs", "flavors", "fonts"].flatMap((d) =>
  nonEmpty(readdirSync(join(ROOT, "foundry", d)).filter((f) => f.endsWith(".yaml")).sort(), `directory ${d}`)
    .map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(ROOT, "foundry", d, f), "utf8") })));
const edit = (files: F[], path: string, from: string, to: string): F[] => {
  assert.ok(files.some((f) => f.path === path), `stale edit: no file ${path}`);
  return files.map((f) => (f.path === path ? (assert.ok(f.text.includes(from), `stale edit: "${from}" not in ${path}`), { ...f, text: f.text.replace(from, to) }) : f));
};

/** Everything the toolchain says about a set of files: load's diagnostics plus bindAll's, without repeats. */
function problems(files: F[]): Diag[] {
  const l = core.load(files, SCHEMA);
  const all = [...l.diagnostics, ...(l.project ? core.bindAll(l.project).diagnostics : [])];
  const seen = new Map<string, Diag>();
  for (const d of all) seen.set(JSON.stringify(d), d);
  return [...seen.values()];
}
const errorsOf = (ds: Diag[]) => ds.filter((d) => d.severity === "error");
const norm = (p: string) => p.replace(/\\/g, "/");

// -- the oracle: where does a (line, col) land in the file text?
/** UTF-16 offset of a 1-based line and column. A leading BOM is not a column; a CRLF ends a line at the \n. */
function offsetOf(text: string, line: number, col: number): number {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const body = text.slice(bom);
  const starts = [0];
  for (let i = 0; i < body.length; i++) if (body[i] === "\n") starts.push(i + 1);
  const start = starts[line - 1];
  assert.ok(line >= 1 && start !== undefined, `line ${line} does not exist (file has ${starts.length} lines)`);
  const next = starts[line];
  const content = body.slice(start, next === undefined ? body.length : next - 1).replace(/\r$/, "");
  assert.ok(col >= 1 && col - 1 <= content.length, `column ${col} is outside line ${line} ${JSON.stringify(content)}`);
  return bom + start + col - 1;
}
/** The source range [start, end) of the value at `path` in document `docId` (Kind/name), from the yaml package. */
function valueRange(text: string, docId: string, path: string): [number, number] {
  const docs = nonEmpty(parseAllDocuments(text), "yaml documents");
  for (const d of docs) {
    const js: any = d.toJS();
    if (!js?.kind || !js?.metadata?.name || `${js.kind}/${js.metadata.name}` !== docId) continue;
    let node: any = d.contents;
    for (const m of path.matchAll(/([^.[\]]+)|\[(\d+)\]/g)) {
      node = m[2] !== undefined ? node?.items?.[Number(m[2])] : node?.get?.(m[1], true);
      assert.ok(node?.range, `path ${path} does not exist in ${docId}`);
    }
    return [node.range[0], node.range[1]];
  }
  throw new Error(`no document ${docId} in the file`);
}
const fileOf = (files: F[], d: Diag): F => {
  const f = files.find((x) => norm(x.path) === d.span.file);
  assert.ok(f, `diagnostic names a file that was not given: ${d.span.file}`);
  return f;
};
const sliceOf = (files: F[], d: Diag): string => {
  const f = fileOf(files, d);
  const s = offsetOf(f.text, d.span.line, d.span.col), e = offsetOf(f.text, d.span.endLine, d.span.endCol);
  assert.ok(s <= e, `span ends before it starts: ${JSON.stringify(d.span)}`);
  return f.text.slice(s, e);
};
/** L1: the text at the span is inside the value's source text, and equals it unless this is a one-character syntax span. */
function checkL1(files: F[], d: Diag, oneChar = false): void {
  const f = fileOf(files, d), slice = sliceOf(files, d);
  const s = offsetOf(f.text, d.span.line, d.span.col), e = offsetOf(f.text, d.span.endLine, d.span.endCol);
  const [rs, re] = valueRange(f.text, d.doc, d.path);
  const value = f.text.slice(rs, re);
  const where = `${d.span.file}:${d.span.line}:${d.span.col} ${d.doc} ${d.path}`;
  assert.equal(d.text, value, `${where}: text must be the exact source slice of the value`);
  assert.ok(rs <= s && e <= re, `${where}: L1: slice ${JSON.stringify(slice)} is not inside the value ${JSON.stringify(value)}`);
  if (!oneChar) assert.equal(slice, value, `${where}: L1: a non-syntax error spans the whole value`);
  else assert.equal(slice.length, 1, `${where}: a plain-scalar syntax error spans the offending character`);
}

// ---------------------------------------------------------------- a tiny project whose every line is hand-countable
const hdr = (kind: string, name: string) => `apiVersion: typemason/v1alpha1\nkind: ${kind}\nmetadata: { name: ${name} }\nspec:\n`;
const BAD = "t/flavors/bad.yaml";
const base = (badText: string, notdefExtra = ""): F[] => [
  { path: "t/flavors/vm.yaml", text: hdr("Flavor", "vm") + "  type: Style\n  tokens:\n    x_height: 0.5 * upm\n    cap_height: 0.7 * upm\n    ascender: 0.75 * upm\n    descender: -0.2 * upm\n    line_gap: 0 * upm\n" },
  { path: "t/glyphs/notdef.yaml", text: hdr("Glyph", ".notdef") + notdefExtra + "  use: []\n  advance: 0.5 * upm\n" },
  { path: "t/fonts/f.yaml", text: hdr("Font", "f") + "  family: F\n  version: \"0.001\"\n  upm: 1000\n  layers: [vm, bad]\n  glyphs: [.notdef]\n  defaultMaster: m\n  masters:\n    - { name: m, location: {}, layers: [] }\n" },
  { path: BAD, text: badText },
];
// bad.yaml lines: 1 apiVersion, 2 kind, 3 metadata, 4 spec:, 5 "  type: Style", 6 "  tokens:", 7 the value line
const flavor = (tail: string) => hdr("Flavor", "bad") + "  type: Style\n" + tail;

// ================================================================ L1 over scalar styles (property)
// Each error kind: two halves, joined by a space (or a line break for the multi-line style).
const KINDS: { name: string; parts: [string, string]; syntax: boolean }[] = [
  { name: "unknown name", parts: ["x_hieght", "+ 1"], syntax: false },
  { name: "unit mismatch (length + ratio)", parts: ["x_height", "+ 1"], syntax: false },
  { name: "syntax error", parts: ["1 +", "* 2"], syntax: true },
];
type Style = { name: string; build: (p: [string, string]) => string; oneChar: boolean; valueLine: number; valueCol: number };
const STYLES: Style[] = [
  // line 7: 4 spaces, "width:" is cols 5-10, a space, so the value starts at col 12
  { name: "plain", build: (p) => `  tokens:\n    width: ${p[0]} ${p[1]}\n`, oneChar: true, valueLine: 7, valueCol: 12 },
  { name: "double-quoted", build: (p) => `  tokens:\n    width: "${p[0]} ${p[1]}"\n`, oneChar: false, valueLine: 7, valueCol: 12 },
  { name: "single-quoted", build: (p) => `  tokens:\n    width: '${p[0]} ${p[1]}'\n`, oneChar: false, valueLine: 7, valueCol: 12 },
  // line 6: "  tokens: { stem: 1, width: " is 28 characters, so the value starts at col 29
  { name: "flow mapping", build: (p) => `  tokens: { stem: 1, width: ${p[0]} ${p[1]} }\n`, oneChar: true, valueLine: 6, valueCol: 29 },
  { name: "block scalar", build: (p) => `  tokens:\n    width: |\n      ${p[0]} ${p[1]}\n`, oneChar: false, valueLine: 7, valueCol: 12 },
  { name: "multi-line plain", build: (p) => `  tokens:\n    width: ${p[0]}\n      ${p[1]}\n`, oneChar: false, valueLine: 7, valueCol: 12 },
];
const ENCODINGS: { name: string; apply: (t: string) => string }[] = [
  { name: "LF", apply: (t) => t },
  { name: "CRLF", apply: (t) => t.replace(/\n/g, "\r\n") },
  { name: "BOM", apply: (t) => "\uFEFF" + t },
  { name: "BOM+CRLF", apply: (t) => "\uFEFF" + t.replace(/\n/g, "\r\n") },
];
for (const style of STYLES) for (const kind of KINDS) for (const enc of ENCODINGS)
  test(`L1: ${kind.name} in a ${style.name} scalar, ${enc.name}: the span is inside the value, and is the value unless it is a one-character syntax span`, () => {
    const files = base(enc.apply(flavor(style.build(kind.parts))));
    const errs = errorsOf(problems(files));
    assert.ok(errs.length >= 1, "the broken value must be reported");
    const mine = errs.filter((d) => d.span.file === BAD);
    assert.ok(mine.length >= 1, `no error in ${BAD}: ${errs.map((d) => core.format(d)).join("\n")}`);
    for (const d of errs) {
      assert.equal(d.doc, "Flavor/bad");
      assert.equal(d.path, "spec.tokens.width");
      // one character only for a Peggy syntax error in a single-line plain scalar; everything else spans the whole scalar
      checkL1(files, d, kind.syntax && style.oneChar);
    }
    // the position does not depend on the file's line endings or BOM
    const d = mine[0]!;
    assert.equal(d.span.line, style.valueLine);
    if (kind.syntax && style.oneChar) {
      // "1 + * 2": the offending "*" is the 5th character, so it sits 4 columns after the value start
      assert.equal(d.span.col, style.valueCol + 4);
      assert.equal(d.span.endLine, style.valueLine);
      assert.equal(d.span.endCol, style.valueCol + 5);
    } else assert.equal(d.span.col, style.valueCol);
  });

// ================================================================ pinned positions, counted by hand
test("L1 pinned: an unquoted unknown name spans the whole scalar (line 7 col 12 to col 24)", () => {
  // "    width: x_hieght + 1": value starts col 12; "x_hieght + 1" is 8 + 3 + 1 = 12 characters, so end is col 24.
  const files = base(flavor("  tokens:\n    width: x_hieght + 1\n"));
  const d = errorsOf(problems(files))[0]!;
  assert.deepEqual(d.span, { file: BAD, line: 7, col: 12, endLine: 7, endCol: 24 });
  assert.equal(d.text, "x_hieght + 1");
  assert.equal(d.doc, "Flavor/bad");
  assert.equal(d.path, "spec.tokens.width");
  assert.match(d.message, /x_hieght/);
});
test("L1 pinned: a quoted scalar includes its quotes (col 12 to col 26)", () => {
  const files = base(flavor('  tokens:\n    width: "x_hieght + 1"\n'));
  const d = errorsOf(problems(files))[0]!;
  assert.deepEqual(d.span, { file: BAD, line: 7, col: 12, endLine: 7, endCol: 26 });
  assert.equal(d.text, '"x_hieght + 1"');
});
test("L1 pinned: a value in a flow mapping starts at col 29 and ends before the space and brace", () => {
  const files = base(flavor("  tokens: { stem: 1, width: x_hieght + 1 }\n"));
  const d = errorsOf(problems(files))[0]!;
  assert.deepEqual(d.span, { file: BAD, line: 6, col: 29, endLine: 6, endCol: 41 });
  assert.equal(d.text, "x_hieght + 1");
});
test("L1 pinned: a Peggy syntax error in a plain scalar points at the offending character only", () => {
  // "    width: 1 + * 2": value starts col 12; "1 + * 2" puts "*" at index 4, so col 16. Peggy itself reports offset 4.
  const files = base(flavor("  tokens:\n    width: 1 + * 2\n"));
  const d = errorsOf(problems(files))[0]!;
  assert.deepEqual(d.span, { file: BAD, line: 7, col: 16, endLine: 7, endCol: 17 });
  assert.equal(sliceOf(files, d), "*");
  assert.equal(d.text, "1 + * 2", "the value text is still the whole value");
  // an unknown character: "1 @ 2" puts "@" at index 2, so col 14
  const files2 = base(flavor("  tokens:\n    width: 1 @ 2\n"));
  const d2 = errorsOf(problems(files2))[0]!;
  assert.deepEqual(d2.span, { file: BAD, line: 7, col: 14, endLine: 7, endCol: 15 });
});
test("L1 pinned: a syntax error in a quoted scalar spans the whole scalar, never a wrong column", () => {
  const files = base(flavor('  tokens:\n    width: "1 + * 2"\n'));
  const d = errorsOf(problems(files))[0]!;
  assert.deepEqual(d.span, { file: BAD, line: 7, col: 12, endLine: 7, endCol: 21 }); // 9 characters with the quotes
});
test("L1 pinned: a multi-line plain scalar spans from its first character to the end of its last line", () => {
  // line 7 "    width: x_hieght" (value at col 12), line 8 "      + 1": "+ 1" is cols 7-9, so end col 10.
  const files = base(flavor("  tokens:\n    width: x_hieght\n      + 1\n"));
  const d = errorsOf(problems(files))[0]!;
  assert.deepEqual(d.span, { file: BAD, line: 7, col: 12, endLine: 8, endCol: 10 });
  assert.equal(d.text, "x_hieght\n      + 1");
});
test("L1 pinned: CRLF is one line break and the text keeps the exact source slice", () => {
  const files = base(flavor("  tokens:\n    width: x_hieght\n      + 1\n").replace(/\n/g, "\r\n"));
  const d = errorsOf(problems(files))[0]!;
  assert.deepEqual(d.span, { file: BAD, line: 7, col: 12, endLine: 8, endCol: 10 });
  assert.equal(d.text, "x_hieght\r\n      + 1", "ruling 2: the exact source slice, not a normalised string");
});
test("L1 pinned: a BOM is not a column", () => {
  // line 1 is "apiVersion: typemason/v2": the value starts at col 13 and "typemason/v2" is 12 characters, so end col 25.
  const text = "\uFEFF" + flavor("  tokens: {}\n").replace("typemason/v1alpha1", "typemason/v2");
  const files = base(text);
  const d = problems(files).find((x) => x.span.file === BAD && x.severity === "error" && x.span.line === 1)!;
  assert.ok(d, "the bad apiVersion must be reported at line 1");
  assert.deepEqual(d.span, { file: BAD, line: 1, col: 13, endLine: 1, endCol: 25 });
  assert.equal(d.text, "typemason/v2");
});
test("L1 pinned: a tab counts as one column", () => {
  // "    width:<TAB>x_hieght + 1": "    width:" is 10 columns, the tab is col 11, the value starts at col 12.
  const files = base(flavor("  tokens:\n    width:\tx_hieght + 1\n"));
  const d = errorsOf(problems(files))[0]!;
  assert.deepEqual(d.span, { file: BAD, line: 7, col: 12, endLine: 7, endCol: 24 });
});
test("L1 pinned: columns count UTF-16 code units (an astral character is two, a BMP character one)", () => {
  const point = (note: string) => `apiVersion: typemason/v1alpha1\nkind: Flavor\nmetadata: { annotations: { n: "${note}" }, name: "bad name" }\nspec:\n  type: Style\n`;
  // metadata: cols 1-9, space, "{" 11, space, "annotations:" 13-24, space, "{" 26, space, "n:" 28-29, space,
  // then '"' 31, the note, '"', space, "}", ",", space, "name:" and a space, then the value '"bad name"' (10 characters).
  //   astral note (2 units, cols 32-33): closing quote 34, space 35, "}" 36, "," 37, space 38, "name:" 39-43, space 44, value at 45, end 55.
  //   BMP note   (1 unit,  col 32):      everything after moves one column left: value at 44, end 54.
  for (const [note, col] of [["\u{1F600}", 45], ["\u00E9", 44]] as const) {
    const files = base(point(note));
    const d = errorsOf(problems(files)).find((x) => x.span.file === BAD && x.span.line === 3)!;
    assert.ok(d, `the invalid name must be reported on line 3 (note ${JSON.stringify(note)})`);
    assert.deepEqual(d.span, { file: BAD, line: 3, col, endLine: 3, endCol: col + 10 });
    assert.equal(d.text, '"bad name"');
    assert.equal(sliceOf(files, d), '"bad name"');
  }
});

// ================================================================ YAML syntax errors: the yaml error's range
test("L1: a YAML syntax error is located at the range the yaml package reports", () => {
  const text = "apiVersion: typemason/v1alpha1\nkind: Flavor\nmetadata: { name: bad }\nspec:\n  type: Style\n  tokens: { stem: 1,\n    width: 2\n";
  const lc = new LineCounter();
  const doc = parseDocument(text, { lineCounter: lc });
  const err = nonEmpty(doc.errors, "yaml errors")[0]!;
  const [a, b] = err.linePos!;
  const files = base(text);
  const d = errorsOf(problems(files)).find((x) => x.span.file === BAD && x.span.line === a.line && x.span.col === a.col);
  assert.ok(d, `no diagnostic at ${a.line}:${a.col} (the yaml error "${err.message.split("\n")[0]}")`);
  assert.equal(d.span.endLine, (b ?? a).line);
  assert.equal(d.span.endCol, (b ?? a).col);
});

// ================================================================ file names
test("spans carry the path given to load, normalised to forward slashes", () => {
  const files = base(flavor("  tokens:\n    width: x_hieght + 1\n")).map((f) => (f.path === BAD ? { ...f, path: "t\\flavors\\bad.yaml" } : f));
  const d = errorsOf(problems(files))[0]!;
  assert.equal(d.span.file, "t/flavors/bad.yaml");
  assert.ok(core.format(d).startsWith("t/flavors/bad.yaml:7:12: error: "), core.format(d));
});

// ================================================================ the format (ruling 7)
test("format: file:line:col: error|warning: Kind/name path: reason", () => {
  const files = base(flavor("  tokens:\n    width: x_hieght + 1\n"));
  const d = errorsOf(problems(files))[0]!;
  const line = core.format(d);
  assert.ok(line.startsWith(`${BAD}:7:12: error: Flavor/bad spec.tokens.width`), line);
  assert.ok(line.includes("x_hieght"), "the line names the value");
  assert.ok(!/[\r\n]/.test(line), "one line per problem");
});
test("format: newlines in the value text are shown as \\n and the problem stays on one line", () => {
  const files = base(flavor("  tokens:\n    width: x_hieght\n      + 1\n"));
  const d = errorsOf(problems(files))[0]!;
  const line = core.format(d);
  assert.ok(!/[\r\n]/.test(line), JSON.stringify(line));
  assert.ok(line.includes("x_hieght\\n"), `expected the two characters \\n in ${JSON.stringify(line)}`);
});
test("format: a warning says warning", () => {
  const warn = problems(SAMPLE).filter((d) => d.severity === "warning");
  assert.ok(nonEmpty(warn, "sample warnings").length >= 1);
  for (const d of warn) assert.match(core.format(d), /^[^\s:]+:\d+:\d+: warning: \S+/);
});

// ================================================================ L1 over broken copies of the sample sources
interface Case { file: string; replace: string; by: string; message?: string; font?: string }
const INVALID = nonEmpty(parse(readFileSync(join(ROOT, "fixtures/invalid.yaml"), "utf8")) as Case[], "fixtures/invalid.yaml");
const INLINE: Case[] = [
  { file: "glyphs/o.yaml", replace: "1.07 * x_height", by: "x_height + 10" },
  { file: "flavors/base.yaml", replace: "stem: 0.168 * x_height", by: "stem: hairline" },
  { file: "flavors/bold.yaml", replace: "join_thin: 0.5", by: "join_thin: 0.5\n    overshoot2: prev * 2" },
  { file: "flavors/base.yaml", replace: "straight: 0.17 * x_height", by: "straight: 0.17" },
  { file: "glyphs/n.yaml", replace: "part: shoulder", by: "part: shoulderr" },
  { file: "glyphs/space.yaml", replace: "advance: 0.5 * x_height", by: "advance: 0.5 * x_heigth" },
  { file: "parts/parts.yaml", replace: "right:  { at: [width, height / 2] }", by: "right:  { at: [widthh, height / 2] }" },
  { file: "fonts/first-slice.yaml", replace: "defaultMaster: regular", by: "defaultMaster: regularr" },
  { file: "flavors/bold.yaml", replace: "matchNames: [v]", by: "matchNames: [vv]" },
  { file: "glyphs/n.yaml", replace: "unicodes: [U+006E]", by: "unicodes: [U+006E, U+0020]" },
];
const applyCase = (c: Case): F[] => {
  let files = edit(SAMPLE, c.file, c.replace, c.by);
  if (c.font) files = edit(files, "fonts/first-slice.yaml", "layers: [base, grotesque]", `layers: ${c.font}`);
  return files;
};
for (const [i, c] of [...INVALID, ...INLINE].entries())
  test(`L1 over a broken sample #${i + 1} (${c.file}: ${c.replace.slice(0, 30)} -> ${c.by.slice(0, 30).replace(/\n/g, " ")}): every error's span is inside its value and equals it`, () => {
    const files = applyCase(c);
    const errs = nonEmpty(errorsOf(problems(files)), "errors from a broken sample");
    for (const d of errs) checkL1(files, d);
  });

// ================================================================ runtime errors carry spans too
test("L1: a value-dependent error from resolve (division by zero) is located and spans the whole value", () => {
  const body = "  tokens:\n    zero_r: 0\n    ratio_a: 1 / zero_r\n"; // line 8: value "1 / zero_r" at col 14, 10 characters
  const files = base(flavor(body), "  params: { p: ratio_a }\n");
  const l = core.load(files, SCHEMA);
  assert.deepEqual(l.diagnostics, []);
  const b = core.bind(l.project!, "f");
  assert.deepEqual(errorsOf(b.diagnostics), [], "bind needs no numbers, so it does not see a division by zero");
  assert.ok(b.bound, "a Bound exists");
  const r = core.resolveGlyph(b.bound, ".notdef", "m");
  const errs = nonEmpty(errorsOf(r.diagnostics), "resolve errors");
  assert.match(errs.map((d) => core.format(d)).join("\n"), /zero|divi/i);
  for (const d of errs) checkL1(files, d);
  const d = errs.find((x) => x.text === "1 / zero_r");
  assert.ok(d, "an error points at the division itself");
  assert.deepEqual(d.span, { file: BAD, line: 8, col: 14, endLine: 8, endCol: 24 });
});
