/** Undo/redo for one source text: immutable, in memory. `saved` is the text last written to disk. */
export interface History { saved: string; present: string; past: string[]; future: string[] }
const CAP = 200;

export const newHistory = (source: string): History => ({ saved: source, present: source, past: [], future: [] });
export const record = (h: History, source: string): History =>
  source === h.present ? h : { saved: h.saved, present: source, past: [...h.past, h.present].slice(-CAP), future: [] };
export const undo = (h: History): History => {
  const prev = h.past[h.past.length - 1];
  return prev === undefined ? h : { saved: h.saved, present: prev, past: h.past.slice(0, -1), future: [h.present, ...h.future] };
};
export const redo = (h: History): History => {
  const next = h.future[0];
  return next === undefined ? h : { saved: h.saved, present: next, past: [...h.past, h.present], future: h.future.slice(1) };
};
export const canUndo = (h: History) => h.past.length > 0;
export const canRedo = (h: History) => h.future.length > 0;
export const isDirty = (h: History) => h.present !== h.saved;
export const markSaved = (h: History): History => ({ ...h, saved: h.present });
