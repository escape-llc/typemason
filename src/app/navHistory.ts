/** The app's back/forward history (issue #122). Pure: no React, no DOM; no function changes its input. */

export type Location =
  | { page: "overview" | "unicode" | "jobs" | "diagnostics" }
  | { page: "glyph" | "edit"; font: string; glyph: string };

export type NavHistory = { entries: Location[]; index: number };

export const HISTORY_LIMIT = 100;

export function sameLocation(a: Location, b: Location): boolean {
  if (a.page !== b.page) return false;
  if ((a.page === "glyph" || a.page === "edit") && (b.page === "glyph" || b.page === "edit")) return a.font === b.font && a.glyph === b.glyph;
  return true;
}

export const createHistory = (loc: Location): NavHistory => ({ entries: [loc], index: 0 });
export const current = (h: NavHistory): Location => h.entries[h.index]!;
export const canGoBack = (h: NavHistory): boolean => h.index > 0;
export const canGoForward = (h: NavHistory): boolean => h.index < h.entries.length - 1;

export function navigate(h: NavHistory, loc: Location): NavHistory {
  if (sameLocation(current(h), loc)) return h;
  const entries = [...h.entries.slice(0, h.index + 1), loc];
  if (entries.length > HISTORY_LIMIT) entries.splice(0, entries.length - HISTORY_LIMIT);
  return { entries, index: entries.length - 1 };
}

export const goBack = (h: NavHistory): NavHistory => (canGoBack(h) ? { entries: h.entries, index: h.index - 1 } : h);
export const goForward = (h: NavHistory): NavHistory => (canGoForward(h) ? { entries: h.entries, index: h.index + 1 } : h);
