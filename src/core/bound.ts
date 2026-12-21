// A Bound is a project that bind has checked: every name, reference, port and unit is known to be good.
// Only bind can make one. merge, resolve and explain refuse anything else.
import type { Doc } from "./project.ts";

declare const brand: unique symbol;

/** A deep-frozen copy of everything one Font reaches. Holds plain objects only (no Map or Set), so it can be frozen. */
export interface Bound {
  readonly [brand]: true;
  readonly font: string;
  readonly upm: number;
  /** Every document the Font reaches, by `Kind/name`. */
  readonly docs: Readonly<Record<string, Doc>>;
}

export class NotBoundError extends Error {
  constructor(what: string) {
    super(`${what} is not a Bound. Expected the result of bind(project, font): load, bind, then run.`);
    this.name = "NotBoundError";
  }
}

const made = new WeakSet<object>();

/** Freeze `x` and everything inside it. */
function deepFreeze<T>(x: T): T {
  if (x !== null && typeof x === "object" && !Object.isFrozen(x)) {
    for (const k of Reflect.ownKeys(x)) deepFreeze((x as any)[k]);
    Object.freeze(x);
  }
  return x;
}

export function makeBound(font: string, upm: number, docs: Doc[]): Bound {
  const copy: Record<string, Doc> = {};
  for (const d of docs) copy[`${d.kind}/${d.metadata.name}`] = structuredClone(d);
  const b = deepFreeze({ font, upm, docs: copy }) as unknown as Bound;
  made.add(b);
  return b;
}

export function assertBound(x: unknown): Bound {
  if (x === null || typeof x !== "object" || !made.has(x)) throw new NotBoundError(x === null ? "null" : Array.isArray(x) ? "an array" : typeof x === "object" ? "this object" : `${typeof x} ${String(x)}`);
  return x as Bound;
}

export const findIn = (b: Bound) => (kind: string, name: string): Doc | undefined => {
  const k = `${kind}/${name}`;
  return Object.hasOwn(b.docs, k) ? b.docs[k] : undefined;
};
