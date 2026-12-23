// First-run and open-folder logic (issue #92). Pure: every outside effect comes in through a port, so the
// decisions are tested without Tauri. The real ports live in `tauri-launch.ts`.
import { defaultSettings } from "../../core/settings.ts";
import type { SourceFile } from "../../core/project.ts";
import { defaultLayout, type Layout } from "../../core/workspace.ts";

export type LaunchDecision = { kind: "open"; path: string } | { kind: "default"; notice?: string };

/** Reopen the remembered workspace if it is still there; otherwise use the default one (with a notice when a remembered one vanished). */
export function decideLaunch(o: { remembered: string | null; rememberedExists: boolean }): LaunchDecision {
  if (!o.remembered) return { kind: "default" };
  if (o.rememberedExists) return { kind: "open", path: o.remembered };
  return { kind: "default", notice: `Workspace "${o.remembered}" was not found; opened the default workspace.` };
}

export interface SeedFile { path: string; text: string }

/** The files a new workspace starts with: the bundled foundry, then the default settings. */
export function seedFiles(foundry: SourceFile[], layout: Layout = defaultLayout): SeedFile[] {
  return [
    ...foundry.map((f) => ({ path: `${layout.foundryDir}/${f.path}`, text: f.text })),
    { path: layout.settingsFile, text: JSON.stringify(defaultSettings, null, 2) + "\n" },
  ];
}

export interface SeedPort { exists(path: string): Promise<boolean>; write(path: string, text: string): Promise<void> }

/** Writes the files that are missing and leaves existing ones alone, so running it twice changes nothing. */
export async function seedWorkspace(files: SeedFile[], port: SeedPort): Promise<{ written: string[]; skipped: string[] }> {
  const written: string[] = [], skipped: string[] = [];
  for (const f of files) {
    if (await port.exists(f.path)) { skipped.push(f.path); continue; }
    try { await port.write(f.path, f.text); } catch (e) { throw new Error(`could not seed "${f.path}": ${e instanceof Error ? e.message : String(e)}`); }
    written.push(f.path);
  }
  return { written, skipped };
}

export interface LaunchDeps {
  settings: { getLastWorkspace(): Promise<string | null>; setLastWorkspace(path: string): Promise<void> };
  defaultWorkspacePath(): Promise<string>;
  exists(path: string): Promise<boolean>;
  seed(path: string): Promise<void>;
  load(path: string): Promise<SourceFile[]>;
}
export interface LaunchResult { path: string; files: SourceFile[]; notice?: string }

export async function startup(deps: LaunchDeps): Promise<LaunchResult> {
  const remembered = await deps.settings.getLastWorkspace();
  const rememberedExists = remembered ? await deps.exists(remembered) : false;
  const decision = decideLaunch({ remembered, rememberedExists });
  if (decision.kind === "open") return { path: decision.path, files: await deps.load(decision.path) };
  const path = await deps.defaultWorkspacePath();
  await deps.seed(path);
  const files = await deps.load(path);
  return decision.notice === undefined ? { path, files } : { path, files, notice: decision.notice };
}

/** After the folder dialog: `null` (cancelled) does nothing. A folder that loads is remembered; one that fails is not. */
export async function openFolder(deps: LaunchDeps, path: string | null): Promise<LaunchResult | null> {
  if (path === null) return null;
  const files = await deps.load(path);
  await deps.settings.setLastWorkspace(path);
  return { path, files };
}