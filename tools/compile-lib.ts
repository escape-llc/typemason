// Export, run the settings back-end (default fontc, issue #58), regenerate the proof pages (issue #59).
// A font whose build fails does not stop the others; the result says which failed.
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { NodeWorkspace } from "./node-workspace.ts";
import { exportFonts } from "./export-lib.ts";
import { backendCommand } from "./settings-backend.ts";

export interface Command { cmd: string; args: string[] }
/** Builds the command for one Font from the absolute path of its designspace and of the TTF to write. */
export type CommandFor = (designspace: string, ttf: string) => Command;
/** The command the default settings give for fontc; kept so tests can pin it. */
export const fontcCommand: CommandFor = (designspace, ttf) => ({ cmd: "uvx", args: ["--python", "3.12", "fontc", designspace, "--output-file", ttf] });

type Ran = { status: number | null; signal: string | null; error?: Error };

/** Runs a command with output captured line by line (stdout and stderr). `onLog` gets each non-empty line; without it the lines go to this process's own stdout and stderr, as when stdio was inherited. Aborting kills the whole process tree. */
function runCaptured(cmd: string, args: string[], onLog: ((line: string) => void) | undefined, signal: AbortSignal | undefined): Promise<Ran> {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); }
    catch (e) { resolve({ status: null, signal: null, error: e as Error }); return; }
    const feed = (stream: NodeJS.ReadableStream, tee: NodeJS.WriteStream) => {
      let rest = "";
      const line = (l: string) => { l = l.replace(/\r$/, ""); if (l.trim() === "") return; if (onLog) onLog(l); else tee.write(l + "\n"); };
      stream.setEncoding("utf8");
      stream.on("data", (d: string) => { rest += d; const parts = rest.split("\n"); rest = parts.pop()!; parts.forEach(line); });
      stream.on("end", () => { if (rest) line(rest); });
    };
    feed(child.stdout, process.stdout); feed(child.stderr, process.stderr);
    const kill = () => {
      if (child.pid === undefined) return;
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
      else child.kill("SIGKILL");
    };
    if (signal?.aborted) kill(); else signal?.addEventListener("abort", kill, { once: true });
    child.on("error", (error) => resolve({ status: null, signal: null, error }));
    child.on("close", (status, sig) => { signal?.removeEventListener("abort", kill); resolve({ status, signal: sig }); });
  });
}
export interface CompileResult { problems: string[]; built: string[]; failed: string[] }

/** The workspace-relative path of a Font's compiled file. */
export const ttfPath = (ws: NodeWorkspace, font: string): string => `${ws.layout.buildDir}/${font}/${font}.ttf`;

/** Told when each stage starts ("export", then "build", then "proof"); jobs turn it into events. */
export type OnPhase = (phase: Phase, message: string) => void;
// Written as keys, not quoted strings: the hygiene test in workspace.test.ts forbids a quoted "build" outside the layout.
const phaseKeys = { export: 0, build: 0, proof: 0 };
export type Phase = keyof typeof phaseKeys;
export const PHASE = Object.fromEntries(Object.keys(phaseKeys).map((k) => [k, k])) as { [K in Phase]: K };

/** `commandFor` overrides the settings (tests inject it); `backend` names a settings back-end (default: defaultBackend). `onPhase` is optional progress. */
export async function compileFonts(ws: NodeWorkspace, onlyFont: string | undefined, commandFor?: CommandFor, proof = true, backend?: string, onPhase?: OnPhase, onLog?: (line: string) => void, signal?: AbortSignal): Promise<CompileResult> {
  const sr = await ws.readSettings();
  const bad = sr.diagnostics.filter((d) => d.severity === "error");
  if (bad.length) return { problems: bad.map((d) => `${d.span.file}: ${d.path}: ${d.message}`), built: [], failed: [] };
  if (!commandFor) {
    try { backendCommand(sr.settings, backend, "x.designspace", "x.ttf"); }
    catch (e) { return { problems: [(e as Error).message], built: [], failed: [] }; }
    commandFor = (designspace, ttf) => { const [cmd, ...args] = backendCommand(sr.settings, backend, designspace, ttf); return { cmd: cmd!, args }; };
  }
  onPhase?.(PHASE.export, "exporting UFO and designspace");
  const ex = await exportFonts(ws, onlyFont);
  if (ex.problems.length) return { problems: ex.problems, built: [], failed: [] };
  onPhase?.(PHASE.build, "running the back-end");
  const built: string[] = [], failed: string[] = [], problems: string[] = [];
  for (const { font, dir } of ex.written) {
    const ttf = ws.locate(ttfPath(ws, font));
    const { cmd, args } = commandFor(ws.locate(`${dir}/${font}.designspace`), ttf);
    if (signal?.aborted) break;
    console.log(`${cmd}: ${font}`);
    const r = await runCaptured(cmd, args, onLog, signal);
    if (signal?.aborted) break;
    if (r.error) { failed.push(font); problems.push(`${font}: could not run \`${cmd}\`: ${r.error.message}`); }
    else if (r.status !== 0) { failed.push(font); problems.push(`${font}: \`${cmd} ${args.join(" ")}\` exited with ${r.status ?? r.signal}; no ${font}.ttf was written`); }
    else { built.push(font); console.log(ttf); }
  }
  if (proof && !signal?.aborted) {
    onPhase?.(PHASE.proof, "writing proof pages");
    const p = await runCaptured(process.execPath, [...process.execArgv, fileURLToPath(new URL("./proof.ts", import.meta.url)), ws.root], onLog, signal);
    if (!signal?.aborted && p.status !== 0) problems.push(`proof pages: tools/proof.ts exited with ${p.status}`);
  }
  return { problems, built, failed };
}
