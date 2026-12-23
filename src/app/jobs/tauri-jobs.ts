// The real process port for jobs (issue #93 slice B): starts `node --import tsx tools/job-cli.ts <workspace>` from the repo root.
// Thin on purpose; the protocol lives in `client.ts`, which is tested. Dev only until the back-end is packaged (issue #114).
import { readTextFile } from "@tauri-apps/plugin-fs";
import { Command } from "@tauri-apps/plugin-shell";
import type { JobProcessPort } from "./client.ts";

declare const __REPO_ROOT__: string;

/** `workspace` is read at start time, so a newly opened folder is used by the next process. */
export function tauriJobPort(workspace: () => string): JobProcessPort {
  return {
    async start({ onLine, onExit }) {
      const cmd = Command.create("job", ["--import", "tsx", "tools/job-cli.ts", workspace()], { cwd: __REPO_ROOT__ });
      cmd.stdout.on("data", (line: string) => onLine(line));
      cmd.stderr.on("data", (line: string) => console.warn(`[job] ${line}`));
      cmd.on("close", (e) => onExit(e.code));
      cmd.on("error", () => onExit(null));
      const child = await cmd.spawn();
      return { write: (text) => { void child.write(text); }, kill: () => { void child.kill(); } };
    },
  };
}
/** Reads one job output (a workspace-relative path) as text. The workspace folder is already in the fs scope. */
export const readWorkspaceText = (workspace: string, path: string): Promise<string> => readTextFile(workspace + "/" + path);
