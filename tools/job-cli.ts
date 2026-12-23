// The job runner over JSON lines (issue #93, SPEC 14.1 "Wire format"): `tsx tools/job-cli.ts <workspaceRoot>`.
// Reads commands (run, cancel) from stdin, one per line; writes only job events and results to stdout, one per line.
// Everything else (the libraries' console output, problems with a command line) goes to stderr, so stdout stays machine-readable.
import { createInterface } from "node:readline";
import { createJobRunner, encodeItem, parseCommand, type Diagnostic } from "../src/core/index.ts";
import { nodeJobHandlers } from "./jobs.ts";

// Console output of the tools must never reach stdout.
console.log = console.error;
console.info = console.error;
console.debug = console.error;

const root = process.argv[2];
if (!root) {
  process.stderr.write("usage: tsx tools/job-cli.ts <workspaceRoot>\n  reads job commands (JSON lines) on stdin, writes job events and results (JSON lines) on stdout\n");
  process.exit(2);
}

const out = (line: string): void => { process.stdout.write(line + "\n"); };
const runner = createJobRunner(nodeJobHandlers(root));
const running = new Set<Promise<void>>();

const failure = (message: string): Diagnostic =>
  ({ severity: "error", span: { file: "", line: 0, col: 0, endLine: 0, endCol: 0 }, doc: "Job", path: "", text: "", message });

createInterface({ input: process.stdin }).on("line", (line) => {
  if (line.trim() === "") return;
  const parsed = parseCommand(line);
  if (!parsed.ok) {
    process.stderr.write(`bad command line: ${parsed.error}\n`);
    out(encodeItem({ id: "", ok: false, outputs: [], diagnostics: [failure(`bad command line: ${parsed.error}`)] }));
    return;
  }
  const c = parsed.command;
  if (c.type === "cancel") { runner.cancel(c.id); return; }
  const p = (async () => { for await (const item of runner.run(c.request)) out(encodeItem(item)); })()
    .catch((e) => { process.stderr.write(`job ${c.request.id} failed: ${(e as Error).message}\n`); })
    .finally(() => { running.delete(p); });
  running.add(p);
}).on("close", () => { void Promise.all(running).then(() => process.exit(0)); });