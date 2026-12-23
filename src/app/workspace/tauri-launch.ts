// The real ports for first-run and open-folder (issue #92): app data folder, remembered path, folder dialog.
// Thin on purpose; the decisions live in `launch.ts`, which is tested. Only used inside Tauri (see main.tsx).
import { appDataDir } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import { exists, mkdir, readTextFile, writeFile } from "@tauri-apps/plugin-fs";
import { foundryFiles } from "../foundry.ts";
import type { Launcher } from "../App.tsx";
import { defaultLayout } from "../../core/workspace.ts";
import { openFolder, seedFiles, seedWorkspace, startup, type LaunchDeps } from "./launch.ts";
import { TauriWorkspace, openWorkspace, tauriFsPort } from "./tauri-workspace.ts";

const slashes = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

export function tauriLauncher(): Launcher & { workspacePath(): string } {
  let current = "";
  const dataDir = async () => { const d = slashes(await appDataDir()); await openWorkspace(d); return d; };
  const settingsPath = async () => `${await dataDir()}/app-settings.json`;
  const enc = new TextEncoder();

  const deps: LaunchDeps = {
    settings: {
      async getLastWorkspace() {
        const p = await settingsPath();
        if (!(await exists(p))) return null;
        try { const v = JSON.parse(await readTextFile(p)); return typeof v.lastWorkspace === "string" ? v.lastWorkspace : null; } catch { return null; }
      },
      async setLastWorkspace(path) {
        const d = await dataDir();
        await mkdir(d, { recursive: true });
        await writeFile(`${d}/app-settings.json`, enc.encode(JSON.stringify({ lastWorkspace: path }, null, 2) + "\n"));
      },
    },
    defaultWorkspacePath: async () => `${await dataDir()}/workspace`,
    async exists(path) { try { await openWorkspace(path); return await exists(path); } catch { return false; } },
    async seed(path) {
      await openWorkspace(path);
      const port = tauriFsPort(path);
      await seedWorkspace(seedFiles(foundryFiles()), {
        exists: async (p) => (await port.readText(p)) !== undefined,
        write: (p, t) => port.writeFile(p, enc.encode(t)),
      });
    },
    async load(path) { await openWorkspace(path); current = path; return new TauriWorkspace(tauriFsPort(path)).readDocuments(); },
  };

  return {
    workspacePath: () => current,
    writeSource: (path, text) => tauriFsPort(current).writeFile(`${defaultLayout.foundryDir}/${path}`, enc.encode(text)),
    start: () => startup(deps),
    async openFolder() {
      const picked = await open({ directory: true, multiple: false });
      return openFolder(deps, typeof picked === "string" ? slashes(picked) : null);
    },
  };
}