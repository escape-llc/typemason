// Builds the command line for a settings back-end (issue #58). Used by the compile tool; no process is started here.
import { dirname } from "node:path";
import type { Settings } from "../src/core/settings.ts";

/** The argv for building `designspacePath` into `outputPath` with the named back-end (default: `defaultBackend`). Throws an Error naming the problem. */
export function backendCommand(settings: Settings, name: string | undefined, designspacePath: string, outputPath: string): string[] {
  const n = name ?? settings.defaultBackend;
  const b = settings.backends[n];
  if (!b) throw new Error(`back-end "${n}" is not in the settings; expected one of: ${Object.keys(settings.backends).join(", ")}`);
  const extra = b.args ?? [];
  switch (b.kind) {
    case "fontc": return [...b.command, ...extra, designspacePath, "--output-file", outputPath];
    case "fontmake": return [...b.command, ...extra, "-m", designspacePath, "-o", "variable", "--output-dir", dirname(outputPath)];
    case "none": throw new Error(`back-end "${n}" has kind "none"; expected a back-end of kind fontc or fontmake to build a font`);
  }
}
