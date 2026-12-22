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
  stages: z.unknown().optional(), // checked by hand in checkStages, so every problem gets its own path
}).strict();

export type StageName = "hint" | "subset" | "compress";
/** Pipeline order. */
export const stageNames: readonly StageName[] = ["hint", "subset", "compress"];
export interface StageConfig {
  enabled: boolean;
  kind: string;
  command: string[];
  args?: string[];
  unicodes?: string;
  quality?: number;
}
export type Stages = { [K in StageName]?: StageConfig };
export type Settings = Omit<z.infer<typeof schema>, "stages"> & { stages: Stages };
export type SettingsResult = { settings: Settings; diagnostics: Diagnostic[] };

const stageKinds: Record<StageName, readonly string[]> = {
  hint: ["ttfautohint", "tilvisan"],
  subset: ["fonttools", "skera"],
  compress: ["fonttools", "ttf2woff2"],
};

/** The measured default command words for each stage and kind. */
export const defaultStageCommands: {
  hint: { ttfautohint: string[]; tilvisan: string[] };
  subset: { fonttools: string[]; skera: string[] };
  compress: { fonttools: string[]; ttf2woff2: string[] };
} = {
  hint: {
    ttfautohint: ["uvx", "--python", "3.12", "--from", "ttfautohint-py", "python", "-m", "ttfautohint"],
    tilvisan: ["tilvisan"],
  },
  subset: {
    fonttools: ["uvx", "--python", "3.12", "--from", "fonttools", "fonttools", "subset"],
    skera: ["skera"],
  },
  compress: {
    fonttools: ["uvx", "--python", "3.12", "--from", "fonttools[woff]", "fonttools", "ttLib.woff2", "compress"],
    ttf2woff2: ["ttf2woff2"],
  },
};

/** The enabled stages, in pipeline order whatever the order in the file. */
export function enabledStages(settings: Settings): StageName[] {
  return stageNames.filter((n) => settings.stages[n]?.enabled === true);
}

/** Lowercase hex code points or ranges, comma separated, no spaces, each at most 10ffff, lo <= hi. */
function validUnicodes(u: string): boolean {
  if (!/^[0-9a-f]+(-[0-9a-f]+)?(,[0-9a-f]+(-[0-9a-f]+)?)*$/.test(u)) return false;
  for (const item of u.split(",")) {
    const [lo = 0, hi] = item.split("-").map((h) => { const s = h.replace(/^0+(?=.)/, ""); return s.length > 6 ? Infinity : parseInt(s, 16); });
    if (lo > 0x10ffff || (hi !== undefined && (hi > 0x10ffff || lo > hi))) return false;
  }
  return true;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

function checkStages(raw: unknown, err: (p: string, t: string, message: string) => void): void {
  if (raw === undefined) return;
  if (!isObj(raw)) { err("stages", show(raw), `stages: expected an object keyed by stage name (${stageNames.join(", ")})`); return; }
  for (const [name, st] of Object.entries(raw)) {
    const base = `stages.${name}`;
    if (!(stageNames as readonly string[]).includes(name)) {
      err(base, show(st), `unknown key "${name}" at ${base}; expected only these stages: ${stageNames.join(", ")}`);
      continue;
    }
    const stage = name as StageName;
    if (!isObj(st)) { err(base, show(st), `${base}: expected an object with enabled, kind and command`); continue; }
    const known = ["enabled", "kind", "command", "args", ...(stage === "subset" ? ["unicodes"] : []), ...(stage === "compress" ? ["quality"] : [])];
    for (const key of Object.keys(st)) {
      if (!known.includes(key)) err(`${base}.${key}`, show(st[key]), `unknown key "${key}" at ${base}.${key}; expected only: ${known.join(", ")}`);
    }
    if (typeof st["enabled"] !== "boolean")
      err(`${base}.enabled`, show(st["enabled"]), st["enabled"] === undefined ? `missing required value at ${base}.enabled; expected true or false` : `${base}.enabled: expected true or false`);
    const kind = st["kind"];
    const allowed = stageKinds[stage];
    if (typeof kind !== "string" || !allowed.includes(kind))
      err(`${base}.kind`, show(kind), kind === undefined ? `missing required value at ${base}.kind; expected one of: ${allowed.join(", ")}` : `${base}.kind: expected one of: ${allowed.join(", ")}`);
    const cmd = st["command"];
    if (cmd === undefined) err(`${base}.command`, show(cmd), `missing required value at ${base}.command; expected an array of words, the first being the executable`);
    else if (!Array.isArray(cmd)) err(`${base}.command`, show(cmd), `${base}.command: expected an array of words`);
    else if (cmd.length === 0) err(`${base}.command`, show(cmd), `${base}.command must have at least one word (the executable)`);
    else cmd.forEach((w, i) => { if (typeof w !== "string" || w === "") err(`${base}.command[${i}]`, show(w), `${base}.command[${i}]: expected a non-empty string word`); });
    const args = st["args"];
    if (args !== undefined) {
      if (!Array.isArray(args)) err(`${base}.args`, show(args), `${base}.args: expected an array of strings`);
      else args.forEach((w, i) => { if (typeof w !== "string") err(`${base}.args[${i}]`, show(w), `${base}.args[${i}]: expected a string`); });
    }
    if (stage === "subset") {
      const u = st["unicodes"];
      if (u === undefined) err(`${base}.unicodes`, show(u), `missing required value at ${base}.unicodes; expected lowercase hex code points or ranges, e.g. "20-7e,a0-ff"`);
      else if (typeof u !== "string" || !validUnicodes(u))
        err(`${base}.unicodes`, show(u), `${base}.unicodes: expected comma-separated lowercase hex code points or lo-hi ranges up to 10ffff, no spaces, e.g. "20-7e,a0-ff,2019"`);
    }
    if (stage === "compress" && "quality" in st) {
      const q = st["quality"];
      if (kind !== "ttf2woff2") err(`${base}.quality`, show(q), `${base}.quality is only allowed with kind "ttf2woff2"`);
      else if (typeof q !== "number" || !Number.isInteger(q) || q < 0 || q > 11) err(`${base}.quality`, show(q), `${base}.quality: expected an integer from 0 to 11`);
    }
  }
}

export const defaultSettings: Settings = {
  stages: {},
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

  checkStages((json as { stages?: unknown } | null)?.stages, err);

  if (diagnostics.length > 0) return { settings: fresh(), diagnostics };
  const { stages, ...rest } = r.data!;
  return { settings: { ...rest, stages: (stages ?? {}) as Stages }, diagnostics };
}
