// Builds the command line for a settings back-end (issue #58). Used by the compile tool; no process is started here.
import type { Settings, StageConfig, StageName } from "../src/core/settings.ts";

const kindsOf: Record<StageName, string[]> = { hint: ["ttfautohint", "tilvisan"], subset: ["fonttools", "skera"], compress: ["fonttools", "ttf2woff2"] };

/** The argv for one pipeline stage (input to output). `enabled` is not looked at. Throws an Error naming the problem. */
export function stageCommand(stage: StageName, config: StageConfig, input: string, output: string): string[] {
  const allowed = kindsOf[stage];
  if (!allowed) throw new Error(`unknown stage "${stage}"; expected one of: ${Object.keys(kindsOf).join(", ")}`);
  if (!allowed.includes(config.kind)) throw new Error(`kind "${config.kind}" does not belong to stage "${stage}"; expected one of: ${allowed.join(", ")}`);
  const head = [...config.command, ...(config.args ?? [])];
  if (stage === "hint") return [...head, input, output];
  if (stage === "subset") {
    if (config.unicodes === undefined) throw new Error(`stage "subset" needs unicodes; expected a string such as "20-7e,a0-ff"`);
    return config.kind === "fonttools"
      ? [...head, input, `--unicodes=${config.unicodes}`, `--output-file=${output}`]
      : [...head, "-p", input, "-u", config.unicodes, "-o", output];
  }
  if (config.kind === "fonttools") return [...head, "-o", output, input];
  const q = config.quality === undefined ? [] : ["-q", String(config.quality)];
  return [...head, input, "-o", output, ...q];
}

/** The argv for building `designspacePath` into `outputPath` with the named back-end (default: `defaultBackend`). Throws an Error naming the problem. */
export function backendCommand(settings: Settings, name: string | undefined, designspacePath: string, outputPath: string): string[] {
  const n = name ?? settings.defaultBackend;
  const b = settings.backends[n];
  if (!b) throw new Error(`back-end "${n}" is not in the settings; expected one of: ${Object.keys(settings.backends).join(", ")}`);
  const extra = b.args ?? [];
  switch (b.kind) {
    case "fontc": return [...b.command, ...extra, designspacePath, "--output-file", outputPath];
    case "fontmake": return [...b.command, ...extra, "-m", designspacePath, "-o", "variable", "--output-path", outputPath];
    case "none": throw new Error(`back-end "${n}" has kind "none"; expected a back-end of kind fontc or fontmake to build a font`);
  }
}
