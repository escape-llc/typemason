import { describe, expect, it } from "vitest";
import {
  HISTORY_LIMIT, canGoBack, canGoForward, createHistory, current, goBack, goForward, navigate, sameLocation,
  type Location, type NavHistory,
} from "./navHistory.ts";

/*
 * Issue #122, Contract: back/forward navigation (pure model), laws N01-N04.
 * Expected values come from the contract text only: a location is overview | unicode | jobs | diagnostics | glyph(font, glyph)
 * | edit(font, glyph); navigate drops forward entries and appends; the same location as the current entry is a no-op returning
 * the same object; at most HISTORY_LIMIT (100) entries, the oldest dropped; goBack/goForward at the end return the same object;
 * no function mutates its input.
 */

const A: Location = { page: "overview" };
const U: Location = { page: "unicode" };
const J: Location = { page: "jobs" };
const D: Location = { page: "diagnostics" };
const G = (font: string, glyph: string): Location => ({ page: "glyph", font, glyph });
const E = (font: string, glyph: string): Location => ({ page: "edit", font, glyph });

/** A fixed pool of distinct locations, covering every page kind. */
const POOL: Location[] = [A, U, J, D, G("arcs", "C"), G("arcs", "B"), G("straight", "C"), E("arcs", "C"), E("arcs", "B"), E("straight", "C")];

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}
const clone = <T,>(o: T): T => JSON.parse(JSON.stringify(o)) as T;

/** Seeded generator (mulberry32), so every run walks the same sequences. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Op = { kind: "nav"; loc: Location } | { kind: "back" } | { kind: "fwd" };
function randomOps(seed: number, n: number): Op[] {
  const r = rng(seed);
  const ops: Op[] = [];
  for (let i = 0; i < n; i++) {
    const x = r();
    ops.push(x < 0.5 ? { kind: "nav", loc: POOL[Math.floor(r() * POOL.length)]! } : x < 0.75 ? { kind: "back" } : { kind: "fwd" });
  }
  return ops;
}
function apply(h: NavHistory, op: Op): NavHistory {
  return op.kind === "nav" ? navigate(h, op.loc) : op.kind === "back" ? goBack(h) : goForward(h);
}
/** Every history reachable along `count` random walks of `len` steps, visited one step at a time (the start included). */
function* walk(count: number, len: number): Generator<{ before: NavHistory; op: Op; after: NavHistory }> {
  for (let seed = 1; seed <= count; seed++) {
    let h = deepFreeze(createHistory(POOL[seed % POOL.length]!));
    for (const op of randomOps(seed * 7919, len)) {
      const after = deepFreeze(apply(h, op));
      yield { before: h, op, after };
      h = after;
    }
  }
}
const seen = (count: number, len: number) => {
  const all = [...walk(count, len)];
  expect(all.length).toBeGreaterThan(0); // not vacuous
  return all;
};

describe("sameLocation", () => {
  it("is true for equal pages and, for glyph and edit, equal font and glyph", () => {
    for (const l of POOL) expect(sameLocation(l, clone(l))).toBe(true);
  });
  it("is false for different pages, and for glyph/edit that differ in font or glyph", () => {
    expect(sameLocation(A, U)).toBe(false);
    expect(sameLocation(J, D)).toBe(false);
    expect(sameLocation(G("arcs", "C"), G("straight", "C"))).toBe(false);
    expect(sameLocation(G("arcs", "C"), G("arcs", "B"))).toBe(false);
    expect(sameLocation(E("arcs", "C"), E("straight", "C"))).toBe(false);
    expect(sameLocation(E("arcs", "C"), E("arcs", "B"))).toBe(false);
  });
  it("glyph and edit of the same font and glyph are different locations", () => {
    expect(sameLocation(G("arcs", "C"), E("arcs", "C"))).toBe(false);
  });
  it("is symmetric over the pool", () => {
    for (const a of POOL) for (const b of POOL) expect(sameLocation(a, b)).toBe(sameLocation(b, a));
  });
});

describe("createHistory, current, canGoBack, canGoForward", () => {
  it("createHistory has one entry and index 0; nothing to go back or forward to", () => {
    const h = createHistory(U);
    expect(h.entries).toEqual([U]);
    expect(h.index).toBe(0);
    expect(current(h)).toEqual(U);
    expect(canGoBack(h)).toBe(false);
    expect(canGoForward(h)).toBe(false);
  });
  it("after navigate, canGoBack is true and canGoForward false; after goBack the reverse", () => {
    const h = navigate(createHistory(A), U);
    expect(h.entries).toEqual([A, U]);
    expect(h.index).toBe(1);
    expect(canGoBack(h)).toBe(true);
    expect(canGoForward(h)).toBe(false);
    const b = goBack(h);
    expect(b.index).toBe(0);
    expect(current(b)).toEqual(A);
    expect(canGoBack(b)).toBe(false);
    expect(canGoForward(b)).toBe(true);
  });
  it("canGoBack is index > 0 and canGoForward is index < entries.length - 1 along random walks", () => {
    for (const { after } of seen(30, 60)) {
      expect(canGoBack(after)).toBe(after.index > 0);
      expect(canGoForward(after)).toBe(after.index < after.entries.length - 1);
      expect(current(after)).toEqual(after.entries[after.index]);
    }
  });
});

describe("navigate", () => {
  it("to the current location returns the same object", () => {
    const h = createHistory(G("arcs", "C"));
    expect(navigate(h, G("arcs", "C"))).toBe(h);
    const h2 = navigate(navigate(h, U), J);
    expect(navigate(h2, { page: "jobs" })).toBe(h2);
  });
  it("to the current location after going back is still a no-op", () => {
    const h = goBack(navigate(createHistory(A), U));
    expect(navigate(h, A)).toBe(h);
  });
  it("appends a different location and moves to it", () => {
    const h = navigate(createHistory(A), U);
    expect(h.entries).toEqual([A, U]);
    expect(current(h)).toEqual(U);
  });
  it("glyph then edit of the same glyph is a new step", () => {
    const h = navigate(createHistory(G("arcs", "C")), E("arcs", "C"));
    expect(h.entries).toHaveLength(2);
  });
  it("after going back it drops every entry after the index, then appends", () => {
    let h = createHistory(A);
    for (const l of [U, J, D]) h = navigate(h, l);
    h = goBack(goBack(h)); // at U
    const n = navigate(h, G("arcs", "C"));
    expect(n.entries).toEqual([A, U, G("arcs", "C")]);
    expect(n.index).toBe(2);
    expect(canGoForward(n)).toBe(false);
  });
  it("a location that equals a forward entry (not the current one) still drops the forward entries", () => {
    let h = createHistory(A);
    for (const l of [U, J]) h = navigate(h, l);
    h = goBack(h); // at U, forward is J
    const n = navigate(h, J);
    expect(n.entries).toEqual([A, U, J]);
    expect(canGoForward(n)).toBe(false);
  });
  it("keeps at most HISTORY_LIMIT entries: the 101st push drops the oldest and the index stays on the new entry", () => {
    expect(HISTORY_LIMIT).toBe(100);
    let h = createHistory(G("f", "g0"));
    for (let i = 1; i < 100; i++) h = navigate(h, G("f", `g${i}`));
    expect(h.entries).toHaveLength(100);
    expect(h.index).toBe(99);
    expect(h.entries[0]).toEqual(G("f", "g0"));
    const n = navigate(h, G("f", "g100"));
    expect(n.entries).toHaveLength(100);
    expect(n.index).toBe(99);
    expect(n.entries[0]).toEqual(G("f", "g1"));
    expect(n.entries[99]).toEqual(G("f", "g100"));
    expect(current(n)).toEqual(G("f", "g100"));
  });
  it("pushing at the limit after going back drops the forward entries first, so nothing else is lost", () => {
    let h = createHistory(G("f", "g0"));
    for (let i = 1; i < 100; i++) h = navigate(h, G("f", `g${i}`));
    h = goBack(h); // at g98, forward g99
    const n = navigate(h, G("f", "new"));
    expect(n.entries).toHaveLength(100);
    expect(n.entries[0]).toEqual(G("f", "g0"));
    expect(n.entries[98]).toEqual(G("f", "g98"));
    expect(n.entries[99]).toEqual(G("f", "new"));
    expect(n.index).toBe(99);
  });
});

describe("goBack and goForward", () => {
  it("at the start goBack returns the same object; at the end goForward returns the same object", () => {
    const h = createHistory(A);
    expect(goBack(h)).toBe(h);
    expect(goForward(h)).toBe(h);
    const h2 = navigate(h, U);
    expect(goForward(h2)).toBe(h2);
    const b = goBack(h2);
    expect(goBack(b)).toBe(b);
  });
  it("move the index by one and never change the entries", () => {
    let h = createHistory(A);
    for (const l of [U, J, D]) h = navigate(h, l);
    const b = goBack(h);
    expect(b.index).toBe(h.index - 1);
    expect(b.entries).toEqual(h.entries);
    expect(goForward(b).index).toBe(h.index);
    expect(goForward(b).entries).toEqual(h.entries);
  });
  it("going back twice from three steps lands two entries earlier (back does not record)", () => {
    let h = createHistory(A);
    for (const l of [U, J]) h = navigate(h, l);
    expect(current(goBack(goBack(h)))).toEqual(A);
    expect(goBack(goBack(h)).entries).toHaveLength(3);
  });
});

describe("no mutation", () => {
  it("none of the functions mutates a deep-frozen input (a mutation throws in strict mode)", () => {
    const h = deepFreeze(navigate(navigate(createHistory(A), U), J));
    const snapshot = clone(h);
    const loc = deepFreeze(G("arcs", "C"));
    expect(() => navigate(h, loc)).not.toThrow();
    expect(() => navigate(h, J)).not.toThrow();
    expect(() => goBack(h)).not.toThrow();
    expect(() => goForward(h)).not.toThrow();
    expect(() => goForward(goBack(h))).not.toThrow();
    expect(h).toEqual(snapshot);
    expect(loc).toEqual({ page: "glyph", font: "arcs", glyph: "C" });
  });
  it("a full history at the limit is not mutated when a push drops the oldest", () => {
    let h = createHistory(G("f", "g0"));
    for (let i = 1; i < 100; i++) h = navigate(h, G("f", `g${i}`));
    deepFreeze(h);
    const snapshot = clone(h);
    navigate(h, G("f", "g100"));
    expect(h).toEqual(snapshot);
  });
});

describe("laws", () => {
  it("N01: navigate then goBack returns to the previous current location (over random walks)", () => {
    for (const { before } of seen(40, 50)) {
      for (const loc of POOL) {
        const n = navigate(before, loc);
        if (sameLocation(current(before), loc)) { expect(n).toBe(before); continue; }
        expect(current(goBack(n))).toEqual(current(before));
      }
    }
  });
  it("N01: goBack then goForward restores the same history, and goForward then goBack likewise, where defined", () => {
    let checkedBack = 0, checkedFwd = 0;
    for (const { after } of seen(40, 60)) {
      if (canGoBack(after)) { expect(goForward(goBack(after))).toEqual(after); checkedBack++; }
      if (canGoForward(after)) { expect(goBack(goForward(after))).toEqual(after); checkedFwd++; }
    }
    expect(checkedBack).toBeGreaterThan(0);
    expect(checkedFwd).toBeGreaterThan(0);
  });
  it("N02: navigate after going back drops every forward entry; canGoForward is then false", () => {
    let checked = 0;
    for (const { after } of seen(40, 60)) {
      if (!canGoForward(after)) continue;
      for (const loc of POOL) {
        if (sameLocation(current(after), loc)) continue;
        const n = navigate(after, loc);
        expect(canGoForward(n)).toBe(false);
        expect(n.entries).toEqual([...after.entries.slice(0, after.index + 1), loc]); // far below the limit here
        expect(current(n)).toEqual(loc);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
  it("N03: no two adjacent entries are the same location, and navigating to the current location returns the same object", () => {
    for (const { after } of seen(60, 80)) {
      for (let i = 1; i < after.entries.length; i++) expect(sameLocation(after.entries[i - 1]!, after.entries[i]!)).toBe(false);
      expect(navigate(after, current(after))).toBe(after);
    }
  });
  it("N04: never more than HISTORY_LIMIT entries and the index is always in range, also across a long walk that overflows", () => {
    // distinct glyph names force more than HISTORY_LIMIT pushes, interleaved with back/forward
    const r = rng(42);
    let h = createHistory(A);
    let max = 0;
    for (let i = 0; i < 600; i++) {
      const x = r();
      h = deepFreeze(x < 0.7 ? navigate(h, G("f", `g${i}`)) : x < 0.85 ? goBack(h) : goForward(h));
      max = Math.max(max, h.entries.length);
      expect(h.entries.length).toBeGreaterThanOrEqual(1);
      expect(h.entries.length).toBeLessThanOrEqual(HISTORY_LIMIT);
      expect(h.index).toBeGreaterThanOrEqual(0);
      expect(h.index).toBeLessThan(h.entries.length);
    }
    expect(max).toBe(HISTORY_LIMIT); // the walk really reached the limit
    for (const { after } of seen(30, 60)) {
      expect(after.index).toBeGreaterThanOrEqual(0);
      expect(after.index).toBeLessThan(after.entries.length);
    }
  });
  it("N04: no function mutates its input (inputs are deep-frozen along every walk step)", () => {
    // seen() freezes every history it produces and applies the next op to the frozen value; a mutation would throw.
    expect(seen(60, 80).length).toBe(60 * 80);
  });
});
