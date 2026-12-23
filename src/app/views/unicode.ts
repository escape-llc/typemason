import type { CodepointEntry } from "@core/index.ts";

export type CodepointClass = CodepointEntry["class"];
export interface CodepointGroup { class: CodepointClass; label: string; entries: CodepointEntry[]; built: number; error: number; missing: number }

const ORDER: [CodepointClass, string][] = [
  ["letter-upper", "Uppercase letters"], ["letter-lower", "Lowercase letters"], ["digit", "Digits"],
  ["punctuation", "Punctuation"], ["symbol", "Symbols"], ["mark", "Marks"], ["other", "Other"],
];

/** `U+0041`: uppercase hex, at least four digits. */
export function codepointLabel(cp: number): string {
  return `U+${cp.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Groups entries by character class in a fixed order; empty classes are left out; entries ascend by codepoint. */
export function groupCodepoints(entries: CodepointEntry[]): CodepointGroup[] {
  const groups: CodepointGroup[] = [];
  for (const [cls, label] of ORDER) {
    const mine = entries.filter((e) => e.class === cls).sort((a, b) => a.codepoint - b.codepoint);
    if (mine.length === 0) continue;
    const count = (s: CodepointEntry["status"]) => mine.filter((e) => e.status === s).length;
    groups.push({ class: cls, label, entries: mine, built: count("built"), error: count("error"), missing: count("missing") });
  }
  return groups;
}
