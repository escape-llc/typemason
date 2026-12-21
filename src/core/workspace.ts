// The workspace manager (issue #47). The caller of the engine builds a Workspace over a root folder it controls and
// passes it in; the engine reads its documents and writes its output through it and holds no folder names of its own.
// The only place the names of the foundry and build folders are spelled is `defaultLayout` below.
// Pure: strings in, data out. The Node implementation is `tools/node-workspace.ts`.
import type { SourceFile } from "./project.ts";
import { defaultSettings, parseSettings, type SettingsResult } from "./settings.ts";

/** Where things live under the workspace root. Paths are relative to the root and use `/`. */
export type Layout = { foundryDir: string; buildDir: string; settingsFile: string; proofDir(font: string): string };

/** The subfolders of the foundry, one per kind of document, in the order documents are read. */
export const DOCUMENT_DIRS = ["parts", "filters", "glyphs", "flavors", "fonts"] as const;

/** A layout from the folder names given; an omitted name takes the default. The proof folder is derived. */
export function makeLayout(o: { foundryDir?: string; buildDir?: string; settingsFile?: string }): Layout {
  const foundryDir = o.foundryDir ?? "foundry", buildDir = o.buildDir ?? "build", settingsFile = o.settingsFile ?? "typemason.settings.json";
  return { foundryDir, buildDir, settingsFile, proofDir: (font) => `${buildDir}/${font}/proof` };
}

export const defaultLayout: Layout = makeLayout({});

export interface Workspace {
  readonly layout: Layout;
  /** Every YAML document of the foundry, sorted by folder (parts, filters, glyphs, flavors, fonts) then name. Paths are relative to the foundry. */
  readDocuments(): Promise<SourceFile[]>;
  /** The settings file at `layout.settingsFile`. An absent file gives `defaultSettings` and no diagnostics; callers must check `diagnostics`. */
  readSettings(): Promise<SettingsResult>;
  /** Write a file at a path relative to the workspace root, creating folders. A path leaving the root is an error. */
  write(path: string, data: string | Uint8Array): Promise<void>;
}

/** Throws an Error naming `path` unless it is a non-empty relative path that stays inside the root (no `..`, no drive, no leading separator). */
export function assertInsideRoot(path: string, what: string): void {
  const bad = (why: string) => new Error(`${what} "${path}" ${why}`);
  if (path === "") throw bad("is empty; expected a path relative to the workspace root");
  if (/^[\\/]/.test(path) || /^[A-Za-z]:/.test(path) || path.includes(":")) throw bad("is not a relative path; expected a path inside the workspace root");
  if (path.split(/[\\/]/).includes("..")) throw bad("leaves the workspace root (it has a `..` segment); expected a path inside the root");
}

/** True for a file name the foundry reads: `.yaml` or `.yml` (case-sensitive). */
export const isDocumentName = (name: string): boolean => /\.ya?ml$/.test(name);

/** Code-unit order, so uppercase sorts before lowercase. */
export const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** A workspace held in memory, for tests and previews. `files` is keyed by path relative to the root. */
export class MemoryWorkspace implements Workspace {
  readonly written = new Map<string, string | Uint8Array>();
  constructor(private readonly files: Record<string, string>, readonly layout: Layout = defaultLayout) {}

  async readDocuments(): Promise<SourceFile[]> {
    assertInsideRoot(this.layout.foundryDir, "foundry folder");
    const prefix = `${this.layout.foundryDir}/`;
    return DOCUMENT_DIRS.flatMap((d) => {
      const dirPrefix = `${prefix}${d}/`;
      return Object.keys(this.files)
        .filter((k) => k.startsWith(dirPrefix) && !k.slice(dirPrefix.length).includes("/") && isDocumentName(k.slice(dirPrefix.length)))
        .map((k) => k.slice(dirPrefix.length)).sort(byName)
        .map((f) => ({ path: `${d}/${f}`, text: this.files[`${dirPrefix}${f}`]! }));
    });
  }

  async readSettings(): Promise<SettingsResult> {
    const text = this.files[this.layout.settingsFile];
    return text === undefined ? { settings: structuredClone(defaultSettings), diagnostics: [] } : parseSettings(text, this.layout.settingsFile);
  }

  async write(path: string, data: string | Uint8Array): Promise<void> {
    assertInsideRoot(path, "write path");
    this.written.set(path, data);
  }
}
