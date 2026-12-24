import { describe, expect, it } from "vitest";
import { canRedo, canUndo, isDirty, markSaved, newHistory, record, redo, undo } from "./editHistory.ts";

// Contract: issue #122 "D. History". History = { saved, present, past, future }, immutable. Expected values are the contract text and hand counts.
describe("newHistory", () => {
  it("saved = present = source, empty stacks, clean", () => {
    const h = newHistory("a");
    expect(h).toEqual({ saved: "a", present: "a", past: [], future: [] });
    expect(canUndo(h)).toBe(false);
    expect(canRedo(h)).toBe(false);
    expect(isDirty(h)).toBe(false);
  });
});

describe("record", () => {
  it("the same text as present gives the very same history", () => {
    const h = newHistory("a");
    expect(record(h, "a")).toBe(h);
  });

  it("a new text pushes present onto past and becomes present", () => {
    const h = record(newHistory("a"), "b");
    expect(h.present).toBe("b");
    expect(h.past).toEqual(["a"]);
    expect(h.future).toEqual([]);
    expect(h.saved).toBe("a");
    expect(canUndo(h)).toBe(true);
    expect(isDirty(h)).toBe(true);
  });

  it("does not mutate the history it is given", () => {
    const h0 = newHistory("a");
    const snapshot = JSON.stringify(h0);
    record(h0, "b");
    expect(JSON.stringify(h0)).toBe(snapshot);
  });

  it("clears the future", () => {
    let h = record(record(newHistory("a"), "b"), "c");
    h = undo(h);
    expect(canRedo(h)).toBe(true);
    h = record(h, "d");
    expect(h.future).toEqual([]);
    expect(canRedo(h)).toBe(false);
    expect(h.past).toEqual(["a", "b"]);
    expect(h.present).toBe("d");
  });

  it("keeps at most 200 past entries, dropping the oldest", () => {
    let h = newHistory("s0");
    for (let i = 1; i <= 250; i++) h = record(h, `s${i}`);
    // past holds s0..s249 (250 entries), trimmed to the newest 200: s50..s249.
    expect(h.past).toHaveLength(200);
    expect(h.past[0]).toBe("s50");
    expect(h.past[199]).toBe("s249");
    expect(h.present).toBe("s250");
    let u = h;
    for (let i = 0; i < 200; i++) u = undo(u);
    expect(u.present).toBe("s50");
    expect(canUndo(u)).toBe(false);
  });

  it("exactly 200 changes lose nothing", () => {
    let h = newHistory("s0");
    for (let i = 1; i <= 200; i++) h = record(h, `s${i}`);
    expect(h.past).toHaveLength(200);
    expect(h.past[0]).toBe("s0");
  });
});

describe("undo and redo", () => {
  it("move along the stacks", () => {
    const h = record(record(newHistory("a"), "b"), "c");
    const u1 = undo(h);
    expect(u1.present).toBe("b");
    expect(u1.past).toEqual(["a"]);
    expect(u1.future).toEqual(["c"]);
    const u2 = undo(u1);
    expect(u2.present).toBe("a");
    expect(canUndo(u2)).toBe(false);
    expect(redo(u2).present).toBe("b");
    expect(redo(redo(u2)).present).toBe("c");
  });

  it("after an undo, redo returns to the edited text", () => {
    const h = record(newHistory("a"), "b");
    expect(redo(undo(h))).toEqual(h);
  });

  it("at an end they return the history unchanged (same object)", () => {
    const h = newHistory("a");
    expect(undo(h)).toBe(h);
    expect(redo(h)).toBe(h);
    const e = record(h, "b");
    expect(redo(e)).toBe(e);
  });

  it("do not mutate their input", () => {
    const h = record(newHistory("a"), "b");
    const snap = JSON.stringify(h);
    undo(h);
    expect(JSON.stringify(h)).toBe(snap);
  });
});

describe("dirty and markSaved", () => {
  it("dirty after an edit, clean again after undoing back to the saved text", () => {
    let h = record(newHistory("a"), "b");
    expect(isDirty(h)).toBe(true);
    h = undo(h);
    expect(isDirty(h)).toBe(false);
    expect(isDirty(redo(h))).toBe(true);
  });

  it("markSaved makes present the saved text and keeps both stacks", () => {
    let h = record(record(newHistory("a"), "b"), "c");
    h = undo(h);
    const s = markSaved(h);
    expect(s.saved).toBe("b");
    expect(s.present).toBe("b");
    expect(s.past).toEqual(["a"]);
    expect(s.future).toEqual(["c"]);
    expect(isDirty(s)).toBe(false);
  });

  it("after saving, a further edit is dirty and undoing it is clean", () => {
    let h = markSaved(record(newHistory("a"), "b"));
    h = record(h, "c");
    expect(isDirty(h)).toBe(true);
    expect(isDirty(undo(h))).toBe(false);
  });

  it("undoing past the saved text is dirty", () => {
    const h = undo(markSaved(record(newHistory("a"), "b")));
    expect(h.present).toBe("a");
    expect(isDirty(h)).toBe(true);
  });
});
