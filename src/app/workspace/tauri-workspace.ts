// A Workspace over the Tauri filesystem (issue #91). The logic is built over a small FsPort so it can be tested
// without Tauri; `tauriFsPort` is the only code that touches `@tauri-apps/plugin-fs`.
import { invoke } from "@tauri-apps/api/core";
import { exists, mkdir, readDir, readTextFile, writeFile } from "@tauri-apps/plugin-fs";
import type { SourceFile } from "../../core/project.ts";
import { parseSettings, defaultSettings, type SettingsResult } from "../../core/settings.ts";
import { DOCUMENT_DIRS, assertInsideRoot, byName, defaultLayout, isDocumentName, type Layout, type Workspace } from "../../core/workspace.ts";

/** All paths are relative to the opened workspace root and use `/`. */
export interface FsPort {
  /** An absent folder gives `[]`. */
  readDir(path: string): Promise<{ name: string; isFile: boolean; isDirectory: boolean }[]>;
  /** An absent file gives `undefined`. */
  readText(path: string): Promise<string | undefined>;
  /** Creates parent folders. */
  writeFile(path: string, data: Uint8Array): Promise<void>;
}

export class TauriWorkspace implements Workspace {
  constructor(private readonly port: FsPort, readonly layout: Layout = defaultLayout) {}

  async readDocuments(): Promise<SourceFile[]> {
    assertInsideRoot(this.layout.foundryDir, "foundry folder");
    const out: SourceFile[] = [];
    for (const d of DOCUMENT_DIRS) {
      const entries = await this.port.readDir(`${this.layout.foundryDir}/${d}`);
      const names = entries.filter((e) => e.isFile && isDocumentName(e.name)).map((e) => e.name).sort(byName);
      for (const n of names) {
        const text = await this.port.readText(`${this.layout.foundryDir}/${d}/${n}`);
        if (text !== undefined) out.push({ path: `${d}/${n}`, text });
      }
    }
    return out;
  }

  async readSettings(): Promise<SettingsResult> {
    const text = await this.port.readText(this.layout.settingsFile);
    return text === undefined ? { settings: structuredClone(defaultSettings), diagnostics: [] } : parseSettings(text, this.layout.settingsFile);
  }

  async write(path: string, data: string | Uint8Array): Promise<void> {
    assertInsideRoot(path, "write path");
    await this.port.writeFile(path, typeof data === "string" ? new TextEncoder().encode(data) : data);
  }
}

/** An FsPort over the real filesystem under `root` (an absolute path). Refuses paths outside the root before any IPC call. */
export function tauriFsPort(root: string): FsPort {
  const base = root.replace(/[\\/]+$/, "");
  const abs = (path: string, allowRoot = false) => {
    if (!(allowRoot && path === "")) assertInsideRoot(path, "path");
    return path === "" ? base : `${base}/${path}`;
  };
  return {
    async readDir(path) {
      const p = abs(path, true);
      return (await exists(p)) ? (await readDir(p)).map((e) => ({ name: e.name, isFile: e.isFile, isDirectory: e.isDirectory })) : [];
    },
    async readText(path) {
      const p = abs(path);
      return (await exists(p)) ? readTextFile(p) : undefined;
    },
    async writeFile(path, data) {
      const p = abs(path);
      const slash = p.lastIndexOf("/");
      if (slash > base.length) await mkdir(p.slice(0, slash), { recursive: true });
      await writeFile(p, data);
    },
  };
}

/** Lets the app read and write inside `root`: asks the shell to add the folder to the filesystem scope. */
export const openWorkspace = (root: string): Promise<void> => invoke("open_workspace", { path: root });
