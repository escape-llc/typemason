// Export, run the settings back-end (default fontc, issue #58), regenerate the proof pages (issue #59).
// A font whose build fails does not stop the others; the result says which failed.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { NodeWorkspace } from "./node-workspace.ts";
import { exportFonts } from "./export-lib.ts";
import { backendCommand } from "./settings-backend.ts";

export interface Command { cmd: string; args: string[] }
/** Builds the command for one Font from the absolute path of its designspace and of the TTF to write. */
export type CommandFor = (designspace: string, ttf: string) => Command;
/** The command the default settings give for fontc; kept so tests can pin it. */
export const fontcCommand: CommandFor = (designspace, ttf) => ({ cmd: "uvx", args: ["--python", "3.12", "fontc", designspace, "--output-file", ttf] });

export interface CompileResult { problems: string[]; built: string[]; failed: string[] }

/** The workspace-relative path of a Font's compiled file. */
export const ttfPath = (ws: NodeWorkspace, font: string): string => `${ws.layout.buildDir}/${font}/${font}.ttf`;

/** `commandFor` overrides the settings (tests inject it); `backend` names a settings back-end (default: defaultBackend). */
export async function compileFonts(ws: NodeWorkspace, onlyFont: string | undefined, commandFor?: CommandFor, proof = true, backend?: string): Promise<CompileResult> {
  const sr = await ws.readSettings();
  const bad = sr.diagnostics.filter((d) => d.severity === "error");
  if (bad.length) return { problems: bad.map((d) => `${d.span.file}: ${d.path}: ${d.message}`), built: [], failed: [] };
  if (!commandFor) {
    try { backendCommand(sr.settings, backend, "x.designspace", "x.ttf"); }
    catch (e) { return { problems: [(e as Error).message], built: [], failed: [] }; }
    commandFor = (designspace, ttf) => { const [cmd, ...args] = backendCommand(sr.settings, backend, designspace, ttf); return { cmd: cmd!, args }; };
  }
  const ex = await exportFonts(ws, onlyFont);
  if (ex.problems.length) return { problems: ex.problems, built: [], failed: [] };
  const built: string[] = [], failed: string[] = [], problems: string[] = [];
  for (const { font, dir } of ex.written) {
    const ttf = ws.locate(ttfPath(ws, font));
    const { cmd, args } = commandFor(ws.locate(`${dir}/${font}.designspace`), ttf);
    console.log(`${cmd}: ${font}`);
    const r = spawnSync(cmd, args, { stdio: "inherit" });
    if (r.error) { failed.push(font); problems.push(`${font}: could not run \`${cmd}\`: ${r.error.message}`); }
    else if (r.status !== 0) { failed.push(font); problems.push(`${font}: \`${cmd} ${args.join(" ")}\` exited with ${r.status ?? r.signal}; no ${font}.ttf was written`); }
    else { built.push(font); console.log(ttf); }
  }
  if (proof) {
    const p = spawnSync(process.execPath, [...process.execArgv, fileURLToPath(new URL("./proof.ts", import.meta.url)), ws.root], { stdio: "inherit" });
    if (p.status !== 0) problems.push(`proof pages: tools/proof.ts exited with ${p.status}`);
  }
  return { problems, built, failed };
}
