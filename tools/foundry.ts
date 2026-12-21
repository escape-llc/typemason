// The foundry is the user's workspace folder: one subfolder per kind of document. Every tool takes the foundry
// folder and finds everything from there. Paths come back relative to it, so diagnostics read `parts/stem.yaml`
// wherever the foundry lives. This is Node file access, so it stays out of src/core.
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const FOUNDRY_DIRS = ["parts", "filters", "glyphs", "flavors", "fonts"] as const;
export const DEFAULT_FOUNDRY = "foundry";

/** Every YAML file under the foundry's subfolders, sorted by folder then name. A missing subfolder is empty. */
export function readFoundry(dir: string = DEFAULT_FOUNDRY): { path: string; text: string }[] {
  const root = resolve(dir);
  return FOUNDRY_DIRS.flatMap((d) => {
    let names: string[];
    try { names = readdirSync(join(root, d)); } catch { return []; }
    return names.filter((f) => /\.ya?ml$/.test(f)).sort()
      .map((f) => ({ path: `${d}/${f}`, text: readFileSync(join(root, d, f), "utf8") }));
  });
}
