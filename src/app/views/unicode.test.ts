import { describe, expect, it } from "vitest";
import { codepointLabel, groupCodepoints } from "./unicode.ts";

// Expected answers: the slice B contract on issue #94, SPEC section 8.1 (listCodepoints classes and statuses), and hand arithmetic.
type Entry = { codepoint: number; char: string; class: string; glyph: string; status: string };
const e = (codepoint: number, cls: string, status = "built"): Entry =>
  ({ codepoint, char: String.fromCodePoint(codepoint), class: cls, glyph: status === "missing" ? "" : `g${codepoint}`, status });
// The function takes the core's CodepointEntry[]; these loose entries are the same shape.
const group = (entries: Entry[]) => groupCodepoints(entries as unknown as Parameters<typeof groupCodepoints>[0]);

describe("codepointLabel", () => {
  it("pads to four digits, uppercase", () => {
    expect(codepointLabel(0x41)).toBe("U+0041");
    expect(codepointLabel(0)).toBe("U+0000");
    expect(codepointLabel(0xa0)).toBe("U+00A0");
    expect(codepointLabel(0xabc)).toBe("U+0ABC");
    expect(codepointLabel(0xffff)).toBe("U+FFFF");
  });
  it("does not pad or truncate beyond four digits", () => {
    expect(codepointLabel(0x1f600)).toBe("U+1F600");
    expect(codepointLabel(0x10ffff)).toBe("U+10FFFF");
  });
});

describe("groupCodepoints", () => {
  it("returns nothing for no entries", () => {
    expect(group([])).toEqual([]);
  });

  it("maps every class to its group, in the fixed order, with the fixed labels", () => {
    const input = [
      e(0x20, "other"), e(0x7e, "symbol"), e(0x300, "mark"), e(0x21, "punctuation"),
      e(0x31, "digit"), e(0x61, "letter-lower"), e(0x41, "letter-upper"),
    ];
    const out = group(input);
    expect(out.map((g) => g.class)).toEqual(["letter-upper", "letter-lower", "digit", "punctuation", "symbol", "mark", "other"]);
    expect(out.map((g) => g.label)).toEqual(["Uppercase letters", "Lowercase letters", "Digits", "Punctuation", "Symbols", "Marks", "Other"]);
    expect(out.map((g) => g.entries.map((x) => x.codepoint))).toEqual([[0x41], [0x61], [0x31], [0x21], [0x7e], [0x300], [0x20]]);
  });

  it("omits empty groups", () => {
    const out = group([e(0x31, "digit"), e(0x41, "letter-upper")]);
    expect(out.map((g) => g.label)).toEqual(["Uppercase letters", "Digits"]);
  });

  it("sorts entries ascending by codepoint whatever the input order", () => {
    const out = group([e(0x5a, "letter-upper"), e(0x41, "letter-upper"), e(0x4d, "letter-upper"), e(0x43, "letter-upper")]);
    expect(out).toHaveLength(1);
    expect(out[0]!.entries.map((x) => x.codepoint)).toEqual([0x41, 0x43, 0x4d, 0x5a]);
  });

  it("counts built, error and missing per group", () => {
    const out = group([
      e(0x41, "letter-upper", "built"), e(0x42, "letter-upper", "error"), e(0x43, "letter-upper", "missing"),
      e(0x44, "letter-upper", "missing"), e(0x45, "letter-upper", "built"), e(0x46, "letter-upper", "built"),
      e(0x31, "digit", "error"),
    ]);
    expect(out[0]).toMatchObject({ class: "letter-upper", built: 3, error: 1, missing: 2 });
    expect(out[1]).toMatchObject({ class: "digit", built: 0, error: 1, missing: 0 });
  });

  it("counts a missing entry (no glyph) as missing", () => {
    const out = group([e(0x7a, "letter-lower", "missing")]);
    expect(out[0]).toMatchObject({ built: 0, error: 0, missing: 1 });
    expect(out[0]!.entries[0]!.glyph).toBe("");
  });

  it("does not mutate its input", () => {
    const input = [e(0x5a, "letter-upper"), e(0x41, "letter-upper"), e(0x31, "digit")];
    const snapshot = JSON.parse(JSON.stringify(input));
    group(input);
    expect(input).toEqual(snapshot);
  });
});
