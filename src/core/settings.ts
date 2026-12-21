// Workspace settings (issue #58): which back-end builds the font and how to start it. Pure: text in, data out.
// The file is JSON, validated with zod. A file is complete or an error: nothing is merged over the defaults.
// Settings never hold secrets and are never written into sources. Callers must check `diagnostics`.
import { z } from "zod";
import type { Diagnostic } from "./contracts.ts";

const word = z.string().min(1, "a command word must not be empty");
const backend = z.object({
  kind: z.enum(["fontc", "fontmake", "none"]),
  command: z.array(word).min(1, "command must have at least one word (the executable)"),
  args: z.array(z.string()).optional(),
  output: z.enum(["variable", "static", "both"]),
}).strict();

const schema = z.object({
  version: z.literal(1),
  defaultBackend: z.string().min(1),
  backends: z.record(z.string(), backend),
}).strict();

export type Settings = z.infer<typeof schema>;
export type SettingsResult = { settings: Settings; diagnostics: Diagnostic[] };

export const defaultSettings: Settings = {
  version: 1,
  defaultBackend: "fontc",
  backends: {
    fontc: { kind: "fontc", command: ["uvx", "--python", "3.12", "fontc"], output: "variable" },
    fontmake: { kind: "fontmake", command: ["uvx", "--python", "3.12", "fontmake"], output: "both" },
  },
};

const fresh = (): Settings => structuredClone(defaultSettings);

/** Dotted path with bracketed indexes, e.g. `backends.fontc.command[1]`. */
function dotted(p: readonly PropertyKey[]): string {
  let s = "";
  for (const k of p) s += typeof k === "number" ? `[${k}]` : s === "" ? String(k) : `.${String(k)}`;
  return s;
}

function valueAt(root: unknown, p: readonly PropertyKey[]): unknown {
  let v: any = root;
  for (const k of p) { if (v === null || typeof v !== "object") return undefined; v = v[k as any]; }
  return v;
}

const show = (v: unknown): string => (v === undefined ? "(missing)" : JSON.stringify(v));

/** Parse and validate the text of a settings file. `path` names the file in diagnostics. */
export function parseSettings(text: string, path: string): SettingsResult {
  const diagnostics: Diagnostic[] = [];
  const err = (p: string, t: string, message: string) =>
    diagnostics.push({ severity: "error", span: { file: path, line: 1, col: 1, endLine: 1, endCol: 1 }, doc: "Settings", path: p, text: t, message });

  let json: unknown;
  try { json = JSON.parse(text.replace(/^\uFEFF/, "")); } catch (e) {
    err("", text.length > 40 ? `${text.slice(0, 40)}...` : text, `${path} is not valid JSON (${(e as Error).message}); expected a JSON object`);
    return { settings: fresh(), diagnostics };
  }

  const r = schema.safeParse(json);
  if (!r.success) {
    for (const issue of r.error.issues) {
      const here = valueAt(json, issue.path);
      if (issue.code === "unrecognized_keys") {
        for (const key of issue.keys) {
          const p = dotted([...issue.path, key]);
          err(p, show(valueAt(json, [...issue.path, key])), `unknown key "${key}" at ${p}; expected only the keys the settings schema defines`);
        }
      } else {
        const p = dotted(issue.path);
        const missing = here === undefined;
        err(p, show(here), missing ? `missing required value at ${p}; expected ${issue.message.replace(/^Invalid input: /, "")}` : `${p}: ${issue.message}`);
      }
    }
  }

  // defaultBackend must name a backend, checked on the raw value so it is reported together with other problems.
  const o = json as { defaultBackend?: unknown; backends?: unknown };
  if (typeof o?.defaultBackend === "string" && o.backends && typeof o.backends === "object" && !Array.isArray(o.backends)) {
    const names = Object.keys(o.backends);
    if (names.length === 0) err("backends", "{}", "backends is empty; expected at least one back-end");
    else if (!names.includes(o.defaultBackend))
      err("defaultBackend", JSON.stringify(o.defaultBackend), `defaultBackend names no back-end; expected one of: ${names.join(", ")}`);
  }

  if (diagnostics.length > 0) return { settings: fresh(), diagnostics };
  return { settings: r.data!, diagnostics };
}
