// Independent tests for the pure job runner (issue #84). Written from the issue's contract only; src/core/jobs.ts did not exist.
// Assumed API: createJobRunner(handlers) -> { run(req): AsyncIterable<JobEvent | JobResult>, cancel(id): boolean }.
// A JobResult is told apart from a JobEvent by having an `ok` property. Events carry `seq`; results do not.
import test from "node:test";
import assert from "node:assert/strict";
import { createJobRunner, type JobEvent, type JobHandler, type JobResult } from "./jobs.ts";

type Item = JobEvent | JobResult;
const isResult = (x: Item): x is JobResult => "ok" in x;
const drain = async (it: AsyncIterable<Item>): Promise<Item[]> => { const out: Item[] = []; for await (const x of it) out.push(x); return out; };
const split = (items: Item[]) => ({ events: items.filter((x) => !isResult(x)) as JobEvent[], results: items.filter(isResult) as JobResult[] });
const req = (id: string, kind = "work", args: Record<string, unknown> = {}) => ({ id, kind, args });
const errDiag = (message: string) => ({ severity: "error" as const, span: { file: "x.yaml" } as any, doc: "d", path: "p", text: "t", message });
const gate = () => { let open!: () => void; const p = new Promise<void>((r) => { open = r; }); return { p, open }; };
const waitAbort = (signal: AbortSignal) => new Promise<void>((r) => { if (signal.aborted) r(); else signal.addEventListener("abort", () => r(), { once: true }); });

test("events come in order with seq 0,1,2 and the phase, message and progress the handler gave", async () => {
  const run = createJobRunner({ work: async (_r, ctx) => { ctx.emit("a", "one", 0); ctx.emit("b", "two", 0.5); ctx.emit("c", "three"); return {}; } });
  const { events } = split(await drain(run.run(req("j1"))));
  const mine = events.filter((e) => ["a", "b", "c"].includes(e.phase));
  assert.deepEqual(mine.map((e) => [e.phase, e.message, e.progress]), [["a", "one", 0], ["b", "two", 0.5], ["c", "three", undefined]]);
  assert.deepEqual(events.map((e) => e.seq), events.map((_, i) => i), "seq is 0,1,2,... with no gaps");
  assert.ok(events.every((e) => e.id === "j1"));
});

test("progress stays within [0,1] and never decreases", async () => {
  const run = createJobRunner({ work: async (_r, ctx) => { for (const p of [0, 0.25, 0.25, 0.8, 1]) ctx.emit("p", "step", p); return {}; } });
  const { events } = split(await drain(run.run(req("j"))));
  const ps = events.map((e) => e.progress).filter((p): p is number => p !== undefined);
  assert.ok(ps.length >= 5);
  for (const p of ps) assert.ok(p >= 0 && p <= 1);
  for (let i = 1; i < ps.length; i++) assert.ok(ps[i]! >= ps[i - 1]!, `progress went down at ${i}`);
});

// Arbiter addition (recorded on #84): the contract says progress never decreases and stays in [0,1], so the runner repairs a handler that goes backwards or out of range.
test("progress is repaired: a value lower than an earlier one is raised to it, and values outside [0,1] are clamped", async () => {
  const run = createJobRunner({ work: async (_r, ctx) => { for (const p of [0.5, 0.8, 0.2, 1.5, -1]) ctx.emit("p", "step", p); return {}; } });
  const { events } = split(await drain(run.run(req("j"))));
  assert.deepEqual(events.map((e) => e.progress), [0.5, 0.8, 0.8, 1, 1]);
});

test("exactly one result, and it is last; ok with empty diagnostics for a quiet handler", async () => {
  const run = createJobRunner({ work: async (_r, ctx) => { ctx.emit("a", "x"); return { outputs: ["a.txt"] }; } });
  const items = await drain(run.run(req("j")));
  const { results } = split(items);
  assert.equal(results.length, 1);
  assert.ok(isResult(items[items.length - 1]!));
  assert.equal(results[0]!.id, "j");
  assert.equal(results[0]!.ok, true);
  assert.deepEqual(results[0]!.outputs, ["a.txt"]);
  assert.deepEqual(results[0]!.diagnostics, []);
  assert.ok(!results[0]!.cancelled);
});

test("a handler that emits nothing still gives exactly one result", async () => {
  const run = createJobRunner({ work: async () => ({}) });
  const { results } = split(await drain(run.run(req("j"))));
  assert.equal(results.length, 1);
  assert.equal(results[0]!.ok, true);
  assert.deepEqual(results[0]!.outputs, []);
});

test("the handler receives the request and an AbortSignal that is not yet aborted", async () => {
  let seen: any;
  const run = createJobRunner({ work: async (r, ctx) => { seen = { r, aborted: ctx.signal.aborted, isSignal: ctx.signal instanceof AbortSignal }; return {}; } });
  await drain(run.run(req("j", "work", { font: "straight", n: 3 })));
  assert.deepEqual(seen.r, { id: "j", kind: "work", args: { font: "straight", n: 3 } });
  assert.equal(seen.aborted, false);
  assert.equal(seen.isSignal, true);
});

test("outputs in the result are sorted, whatever order the handler gave", async () => {
  const run = createJobRunner({ work: async () => ({ outputs: ["build/z.ttf", "build/a/b.ufo", "build/a.txt", "build/B"] }) });
  const { results } = split(await drain(run.run(req("j"))));
  assert.deepEqual(results[0]!.outputs, [...results[0]!.outputs].sort());
  assert.deepEqual([...results[0]!.outputs].sort(), ["build/B", "build/a.txt", "build/a/b.ufo", "build/z.ttf"]);
});

test("unknown kind: ok:false, no diagnostics, a message event names the kind and the known kinds, one result last", async () => {
  const run = createJobRunner({ alpha: async () => ({}), beta: async () => ({}) });
  const items = await drain(run.run(req("j", "gamma")));
  const { events, results } = split(items);
  assert.equal(results.length, 1);
  assert.ok(isResult(items[items.length - 1]!));
  assert.equal(results[0]!.ok, false);
  assert.deepEqual(results[0]!.diagnostics, []);
  const text = events.map((e) => e.message).join("\n");
  assert.match(text, /gamma/);
  assert.match(text, /alpha/);
  assert.match(text, /beta/);
  assert.deepEqual(events.map((e) => e.seq), events.map((_, i) => i));
});

test("a handler that throws gives ok:false carrying the message; no rejection escapes", async () => {
  const run = createJobRunner({ work: async (_r, ctx) => { ctx.emit("a", "before"); throw new Error("kaboom here"); } });
  const items = await drain(run.run(req("j")));
  const { events, results } = split(items);
  assert.equal(results.length, 1);
  assert.ok(isResult(items[items.length - 1]!));
  assert.equal(results[0]!.ok, false);
  assert.match(JSON.stringify(items), /kaboom here/, "the message is reported to the caller");
  assert.ok(events.some((e) => e.message === "before"), "events before the throw are kept");
});

test("a handler that throws a non-Error value is still reported, not rethrown", async () => {
  const run = createJobRunner({ work: async () => { throw "plain string failure"; } });
  const { results } = split(await drain(run.run(req("j"))));
  assert.equal(results.length, 1);
  assert.equal(results[0]!.ok, false);
  assert.match(JSON.stringify(results[0]), /plain string failure/);
});

test("a handler that throws synchronously (not async) is also contained", async () => {
  const run = createJobRunner({ work: (() => { throw new Error("sync boom"); }) as unknown as JobHandler });
  const { results } = split(await drain(run.run(req("j"))));
  assert.equal(results.length, 1);
  assert.equal(results[0]!.ok, false);
});

test("error diagnostics make the job ok:false and are passed through; warnings alone do not", async () => {
  const bad = createJobRunner({ work: async () => ({ diagnostics: [errDiag("broken thing")] }) });
  const r1 = split(await drain(bad.run(req("j")))).results[0]!;
  assert.equal(r1.ok, false);
  assert.equal(r1.diagnostics.length, 1);
  assert.equal(r1.diagnostics[0]!.message, "broken thing");
  const warn = createJobRunner({ work: async () => ({ diagnostics: [{ ...errDiag("meh"), severity: "warning" as const }] }) });
  const r2 = split(await drain(warn.run(req("j")))).results[0]!;
  assert.equal(r2.ok, true);
  assert.equal(r2.diagnostics.length, 1);
});

test("cancel during a run aborts the signal; the result is ok:false, cancelled:true; cancel returned true", async () => {
  let sig: AbortSignal | undefined;
  const run = createJobRunner({ work: async (_r, ctx) => { sig = ctx.signal; ctx.emit("go", "started"); await waitAbort(ctx.signal); return { outputs: ["late.txt"] }; } });
  const it = run.run(req("j"))[Symbol.asyncIterator]();
  const seen: Item[] = [];
  let first = await it.next();
  while (!first.done && !(!isResult(first.value) && first.value.phase === "go")) { seen.push(first.value); first = await it.next(); }
  assert.ok(!first.done);
  assert.equal(run.cancel("j"), true);
  assert.equal(sig!.aborted, true);
  for (let n = await it.next(); !n.done; n = await it.next()) seen.push(n.value);
  const { results } = split(seen);
  assert.equal(results.length, 1);
  assert.equal(results[0]!.ok, false);
  assert.equal(results[0]!.cancelled, true);
  assert.ok(isResult(seen[seen.length - 1]!));
});

test("cancel before the job has started (id unknown to the runner) returns false and does not poison a later run", async () => {
  const run = createJobRunner({ work: async () => ({}) });
  assert.equal(run.cancel("later"), false);
  const { results } = split(await drain(run.run(req("later"))));
  assert.equal(results[0]!.ok, true);
  assert.ok(!results[0]!.cancelled);
});

test("cancel after the job finished returns false and the result stays as it was", async () => {
  const run = createJobRunner({ work: async () => ({ outputs: ["o"] }) });
  const { results } = split(await drain(run.run(req("j"))));
  assert.equal(run.cancel("j"), false);
  assert.equal(results[0]!.ok, true);
  assert.ok(!results[0]!.cancelled);
});

test("cancel of an id that never existed returns false", () => {
  assert.equal(createJobRunner({}).cancel("nope"), false);
});

test("cancelling one job does not abort another with a different id", async () => {
  const sigs: Record<string, AbortSignal> = {};
  const g = gate();
  const run = createJobRunner({ work: async (r, ctx) => { sigs[r.id] = ctx.signal; ctx.emit("go", "x"); await Promise.race([waitAbort(ctx.signal), g.p]); return {}; } });
  const a = run.run(req("a"))[Symbol.asyncIterator](), b = run.run(req("b"))[Symbol.asyncIterator]();
  await a.next(); await b.next();
  assert.equal(run.cancel("a"), true);
  assert.equal(sigs.a!.aborted, true);
  assert.equal(sigs.b!.aborted, false);
  g.open();
  const rest = async (it: AsyncIterator<Item>) => { const o: Item[] = []; for (let n = await it.next(); !n.done; n = await it.next()) o.push(n.value); return split(o).results; };
  const [ra, rb] = await Promise.all([rest(a), rest(b)]);
  assert.equal(ra[0]!.cancelled, true);
  assert.equal(rb[0]!.ok, true);
  assert.ok(!rb[0]!.cancelled);
});

test("a second job with the same id while the first is live is rejected (ok:false, one result) and the first is unharmed", async () => {
  const g = gate();
  const run = createJobRunner({ work: async (_r, ctx) => { ctx.emit("go", "x"); await g.p; return { outputs: ["first.txt"] }; } });
  const first = run.run(req("dup"))[Symbol.asyncIterator]();
  await first.next(); // now live
  const second = split(await drain(run.run(req("dup"))));
  assert.equal(second.results.length, 1);
  assert.equal(second.results[0]!.ok, false);
  assert.match(JSON.stringify(second), /dup/, "names the id");
  g.open();
  const rest: Item[] = [];
  for (let n = await first.next(); !n.done; n = await first.next()) rest.push(n.value);
  const r = split(rest).results;
  assert.equal(r.length, 1);
  assert.equal(r[0]!.ok, true);
  assert.deepEqual(r[0]!.outputs, ["first.txt"]);
});

test("an id can be reused after its job finished, and seq restarts at 0", async () => {
  const run = createJobRunner({ work: async (_r, ctx) => { ctx.emit("a", "x"); return {}; } });
  const one = split(await drain(run.run(req("same"))));
  const two = split(await drain(run.run(req("same"))));
  assert.equal(one.results[0]!.ok, true);
  assert.equal(two.results[0]!.ok, true);
  assert.equal(two.events[0]!.seq, 0);
});

test("an id can be reused after a failed or cancelled job", async () => {
  const run = createJobRunner({ boom: async () => { throw new Error("x"); }, work: async () => ({}) });
  await drain(run.run(req("id", "boom")));
  assert.equal(split(await drain(run.run(req("id", "work")))).results[0]!.ok, true);
});

test("independent jobs interleave and events never carry the wrong id; each has its own seq and one result", async () => {
  const ga = gate(), gb = gate();
  const run = createJobRunner({
    a: async (_r, ctx) => { ctx.emit("a1", "a-one"); await ga.p; ctx.emit("a2", "a-two"); return { outputs: ["a.out"] }; },
    b: async (_r, ctx) => { ctx.emit("b1", "b-one"); await gb.p; ctx.emit("b2", "b-two"); return { outputs: ["b.out"] }; },
  });
  const log: Item[] = [];
  const pump = async (it: AsyncIterable<Item>) => { for await (const x of it) log.push(x); };
  const pa = pump(run.run(req("A", "a"))), pb = pump(run.run(req("B", "b")));
  await new Promise((r) => setTimeout(r, 20));
  gb.open(); await new Promise((r) => setTimeout(r, 20)); ga.open();
  await Promise.all([pa, pb]);
  const forA = log.filter((x) => x.id === "A"), forB = log.filter((x) => x.id === "B");
  assert.equal(forA.length + forB.length, log.length);
  for (const [items, tag, out] of [[forA, "a", "a.out"], [forB, "b", "b.out"]] as const) {
    const { events, results } = split(items);
    assert.deepEqual(events.map((e) => e.seq), events.map((_, i) => i));
    assert.ok(events.filter((e) => e.phase.startsWith(tag)).length === 2);
    assert.equal(results.length, 1);
    assert.deepEqual(results[0]!.outputs, [out]);
  }
  const idxB2 = log.findIndex((x) => x.id === "B" && !isResult(x) && x.phase === "b2");
  const idxA2 = log.findIndex((x) => x.id === "A" && !isResult(x) && x.phase === "a2");
  assert.ok(idxB2 >= 0 && idxA2 >= 0 && idxB2 < idxA2, "B finished its step first, and the order shows it (true interleaving)");
});

test("events and results are plain JSON: a stringify/parse round trip deep-equals", async () => {
  const run = createJobRunner({ work: async (_r, ctx) => { ctx.emit("a", "m", 0.5); ctx.emit("b", "n"); return { outputs: ["z", "a"], diagnostics: [errDiag("bad")] }; }, boom: async () => { throw new Error("e"); } });
  for (const r of [req("1"), req("2", "boom"), req("3", "unknown")]) {
    const items = await drain(run.run(r));
    assert.deepEqual(JSON.parse(JSON.stringify(items)), items);
  }
});
