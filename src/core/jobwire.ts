// The wire format of jobs (issue #93, SPEC 14.1): one JSON object per line. Pure: strings in, data out.
// The app sends commands (run, cancel) and reads items (events, then one result per job).
import type { JobEvent, JobRequest, JobResult } from "./jobs.ts";

export type JobCommand = { type: "run"; request: JobRequest } | { type: "cancel"; id: string };
export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };
type Obj = Record<string, unknown>;

export const encodeCommand = (c: JobCommand): string => JSON.stringify(c);
export const encodeItem = (i: JobEvent | JobResult): string => JSON.stringify(i);

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v !== "";

function json(line: string): Parsed<Obj> {
  if (line.trim() === "") return { ok: false, error: "empty line; expected one JSON object" };
  let v: unknown;
  try { v = JSON.parse(line); } catch (e) { return { ok: false, error: `not valid JSON (${(e as Error).message}); expected one JSON object per line` }; }
  return isObj(v) ? { ok: true, value: v } : { ok: false, error: `expected a JSON object, got ${Array.isArray(v) ? "an array" : typeof v}` };
}

export function parseCommand(line: string): { ok: true; command: JobCommand } | { ok: false; error: string } {
  const j = json(line);
  if (!j.ok) return j;
  const o = j.value;
  if (o.type === "cancel") {
    if (!nonEmpty(o.id)) return { ok: false, error: `cancel needs "id" as a non-empty string, got ${JSON.stringify(o.id)}` };
    return { ok: true, command: { type: "cancel", id: o.id } };
  }
  if (o.type === "run") {
    if (!isObj(o.request)) return { ok: false, error: `run needs "request" as an object, got ${JSON.stringify(o.request)}` };
    const r = o.request;
    if (!nonEmpty(r.id)) return { ok: false, error: `run request needs "id" as a non-empty string, got ${JSON.stringify(r.id)}` };
    if (typeof r.kind !== "string") return { ok: false, error: `run request needs "kind" as a string, got ${JSON.stringify(r.kind)}` };
    if (r.args !== undefined && !isObj(r.args)) return { ok: false, error: `run request "args" must be an object, got ${JSON.stringify(r.args)}` };
    return { ok: true, command: { type: "run", request: { id: r.id, kind: r.kind, args: (r.args as Obj | undefined) ?? {} } } };
  }
  return { ok: false, error: `unknown command type ${JSON.stringify(o.type)}; expected "run" or "cancel"` };
}

export function parseItem(line: string): { ok: true; item: JobEvent | JobResult } | { ok: false; error: string } {
  const j = json(line);
  if (!j.ok) return j;
  const o = j.value;
  if (!nonEmpty(o.id) && o.id !== "") return { ok: false, error: `item needs "id" as a string, got ${JSON.stringify(o.id)}` };
  if ("ok" in o) {
    if (typeof o.ok !== "boolean") return { ok: false, error: `result "ok" must be a boolean, got ${JSON.stringify(o.ok)}` };
    if (!Array.isArray(o.outputs) || !o.outputs.every((x) => typeof x === "string")) return { ok: false, error: `result needs "outputs" as an array of strings` };
    if (!Array.isArray(o.diagnostics)) return { ok: false, error: `result needs "diagnostics" as an array` };
    return { ok: true, item: o as unknown as JobResult };
  }
  if (!Number.isInteger(o.seq) || (o.seq as number) < 0) return { ok: false, error: `event needs "seq" as an integer >= 0, got ${JSON.stringify(o.seq)}` };
  if (typeof o.phase !== "string") return { ok: false, error: `event needs "phase" as a string, got ${JSON.stringify(o.phase)}` };
  if (typeof o.message !== "string") return { ok: false, error: `event needs "message" as a string, got ${JSON.stringify(o.message)}` };
  if (o.progress !== undefined && !(typeof o.progress === "number" && o.progress >= 0 && o.progress <= 1)) return { ok: false, error: `event "progress" must be a number in [0, 1], got ${JSON.stringify(o.progress)}` };
  return { ok: true, item: o as unknown as JobEvent };
}