// The Node workspace: the one place that reads the foundry and writes build output on disk (issue #47). The caller
// gives it the root folder; every path it reads or writes is under that root. Schema reading is not here: the schema
// ships with the engine, not the workspace.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parse } from "yaml";
import type { SourceFile } from "../src/core/index.ts";
import { defaultSettings, parseSettings, type SettingsResult } from "../src/core/settings.ts";
import { DOCUMENT_DIRS, assertInsideRoot, byName, defaultLayout, isDocumentName, type Layout, type Workspace } from "../src/core/workspace.ts";

export class NodeWorkspace implements Workspace {
  readonly root: string;
  constructor(root: string, readonly layout: Layout = defaultLayout) { this.root = resolve(root); }

  /** The absolute location of a root-relative path (for messages; checks the path first). */
  locate(path: string): string { assertInsideRoot(path, "path"); return join(this.root, path); }

  async readDocuments(): Promise<SourceFile[]> {
    assertInsideRoot(this.layout.foundryDir, "foundry folder");
    const out: SourceFile[] = [];
    for (const d of DOCUMENT_DIRS) {
      const dir = join(this.root, this.layout.foundryDir, d);
      let entries;
      try { entries = await readdir(dir, { withFileTypes: true }); } catch { continue; } // a missing subfolder is empty
      const names = entries.filter((e) => e.isFile() && isDocumentName(e.name)).map((e) => e.name).sort(byName);
      for (const f of names) out.push({ path: `${d}/${f}`, text: await readFile(join(dir, f), "utf8") });
    }
    return out;
  }

  async readSettings(): Promise<SettingsResult> {
    const rel = this.layout.settingsFile;
    let text: string;
    try { text = await readFile(this.locate(rel), "utf8"); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return { settings: structuredClone(defaultSettings), diagnostics: [] };
      throw e;
    }
    return parseSettings(text, rel);
  }

  async write(path: string, data: string | Uint8Array): Promise<void> {
    const file = this.locate(path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data);
  }
}

/** The JSON Schema for all documents. It is part of the engine, so it is read from the repository, never from a workspace. */
export function readSchema(): object {
  return parse(readFileSync(new URL("../schema/typemason.v1alpha1.schema.yaml", import.meta.url), "utf8"));
}

/** Read every document, or exit 1 with a message naming where the foundry was expected when there are none. */
export async function readDocumentsOrExit(ws: NodeWorkspace): Promise<SourceFile[]> {
  let docs: SourceFile[];
  try { docs = await ws.readDocuments(); } catch (e) { console.error((e as Error).message); process.exit(1); }
  if (docs.length === 0) { console.error(`no documents found: expected a foundry folder at ${join(ws.root, ws.layout.foundryDir)}`); process.exit(1); }
  return docs;
}
