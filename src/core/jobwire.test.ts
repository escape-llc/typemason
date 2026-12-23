// Independent tests for the job wire format (issue #93 slice A). Written from the contract and SPEC 14.1 only;
// src/core/jobwire.ts did not exist. Expected values are hand-written JSON lines and hand reasoning.
import test from "node:test";
import assert from "node:assert/strict";
import { encodeCommand, encodeItem, parseCommand, parseItem, type JobCommand } from "./jobwire.ts";
import type { JobEvent, JobResult } from "./jobs.ts";

const diag = { severity: "error" as const, span: { file: "a.yaml", line: 1, col: 2, endLine: 1, endCol: 5 }, doc: "Glyph/a", path: "spec.x", text: "1", message: "bad \"quoted\"\nnewline" };
const runCmd: JobCommand = { type: "run", request: { id: "j1", kind: "check", args: { font: "straight", n: [1, 2] } } };
const cancelCmd: JobCommand = { type: "cancel", id: "j1" };
const ev0: JobEvent = { id: "j1", seq: 0, phase: "check", message: "line one\nline two" };
const ev1: JobEvent = { id: "j1", seq: 1, phase: "build", message: "x", progress: 0.5 };
const res: JobResult = { id: "j1", ok: false, cancelled: true, outputs: ["a", "b"], diagnostics: [diag] };
const res2: JobResult = { id: "j2", ok: true, outputs: [], diagnostics: [] };

const bad = (r: { ok: boolean }) => { assert.equal(r.ok, false); return (r as { ok: false; error: string }).error; };
const goodCmd = (r: ReturnType<typeof parseCommand>) => { assert.equal(r.ok, true, JSON.stringify(r)); return (r as { ok: true; command: JobCommand }).command; };
const goodItem = (r: ReturnType<typeof parseItem>) => { assert.equal(r.ok, true, JSON.stringify(r)); return (r as { ok: true; item: JobEvent | JobResult }).item; };

test("encoded lines are one line: no raw newline inside or at the end, even when text holds newlines", () => {
  for (const s of [encodeCommand(runCmd), encodeCommand(cancelCmd), encodeItem(ev0), encodeItem(ev1), encodeItem(res), encodeItem(res2)]) {
    assert.ok(!/[\r\n]/.test(s), JSON.stringify(s));
    assert.doesNotThrow(() => JSON.parse(s));
  }
});

test("encoded lines are plain JSON of the value", () => {
  assert.deepEqual(JSON.parse(encodeCommand(cancelCmd)), { type: "cancel", id: "j1" });
  assert.deepEqual(JSON.parse(encodeItem(ev1)), ev1);
  assert.deepEqual(JSON.parse(encodeItem(res)), res);
});

test("commands round trip", () => {
  assert.deepEqual(goodCmd(parseCommand(encodeCommand(runCmd))), runCmd);
  assert.deepEqual(goodCmd(parseCommand(encodeCommand(cancelCmd))), cancelCmd);
});

test("items round trip: events with and without progress, results with and without cancelled", () => {
  for (const it of [ev0, ev1, res, res2]) assert.deepEqual(goodItem(parseItem(encodeItem(it))), it);
});

test("parseCommand tolerates surrounding whitespace on a line", () => {
  assert.deepEqual(goodCmd(parseCommand(`  ${encodeCommand(cancelCmd)}  `)), cancelCmd);
});

test("a run with no args gets args {}", () => {
  const c = goodCmd(parseCommand('{"type":"run","request":{"id":"a","kind":"check"}}'));
  assert.deepEqual(c, { type: "run", request: { id: "a", kind: "check", args: {} } });
});

test("blank and whitespace-only lines are not commands and not items", () => {
  for (const s of ["", " ", "\t", "  \t "]) {
    assert.match(bad(parseCommand(s)), /\S/);
    assert.match(bad(parseItem(s)), /\S/);
  }
});

test("malformed JSON is an error for both parsers", () => {
  for (const s of ["{", "not json", '{"type":"run",', "[1,"]) {
    assert.ok(bad(parseCommand(s)).length > 0);
    assert.ok(bad(parseItem(s)).length > 0);
  }
});

test("valid JSON that is not an object is an error", () => {
  for (const s of ["null", "42", '"x"', "[]", "true"]) {
    assert.ok(bad(parseCommand(s)).length > 0, s);
    assert.ok(bad(parseItem(s)).length > 0, s);
  }
});

test("wrong or missing command type names what was expected", () => {
  assert.match(bad(parseCommand('{"type":"stop","id":"a"}')), /run/);
  assert.match(bad(parseCommand('{"type":"stop","id":"a"}')), /cancel/);
  assert.match(bad(parseCommand('{"id":"a"}')), /type/);
  assert.match(bad(parseCommand('{"type":5}')), /type/);
});

test("run: id must be a non-empty string, kind a string, args an object; each error names the field", () => {
  const run = (request: string) => parseCommand(`{"type":"run","request":${request}}`);
  assert.match(bad(run('{"kind":"check"}')), /id/);
  assert.match(bad(run('{"id":"","kind":"check"}')), /id/);
  assert.match(bad(run('{"id":7,"kind":"check"}')), /id/);
  assert.match(bad(run('{"id":"a"}')), /kind/);
  assert.match(bad(run('{"id":"a","kind":3}')), /kind/);
  assert.match(bad(run('{"id":"a","kind":"check","args":[1]}')), /args/);
  assert.match(bad(run('{"id":"a","kind":"check","args":"x"}')), /args/);
  assert.match(bad(run('{"id":"a","kind":"check","args":null}')), /args/);
  assert.match(bad(parseCommand('{"type":"run"}')), /request/);
  assert.match(bad(parseCommand('{"type":"run","request":"x"}')), /request/);
});

test("cancel: id must be a non-empty string", () => {
  assert.match(bad(parseCommand('{"type":"cancel"}')), /id/);
  assert.match(bad(parseCommand('{"type":"cancel","id":""}')), /id/);
  assert.match(bad(parseCommand('{"type":"cancel","id":3}')), /id/);
});

test("an item with boolean ok is a result; without it, an event", () => {
  const r = goodItem(parseItem('{"id":"a","ok":true,"outputs":[],"diagnostics":[]}'));
  assert.ok("ok" in r && !("seq" in r));
  const e = goodItem(parseItem('{"id":"a","seq":0,"phase":"p","message":"m"}'));
  assert.ok("seq" in e && !("ok" in e));
});

test("result fields: id string, outputs string array, diagnostics array; errors name the field", () => {
  const r = (body: string) => parseItem(`{"ok":true,${body}}`);
  assert.match(bad(r('"outputs":[],"diagnostics":[]')), /id/);
  assert.match(bad(r('"id":1,"outputs":[],"diagnostics":[]')), /id/);
  assert.match(bad(r('"id":"a","diagnostics":[]')), /outputs/);
  assert.match(bad(r('"id":"a","outputs":"x","diagnostics":[]')), /outputs/);
  assert.match(bad(r('"id":"a","outputs":[1],"diagnostics":[]')), /outputs/);
  assert.match(bad(r('"id":"a","outputs":[]')), /diagnostics/);
  assert.match(bad(r('"id":"a","outputs":[],"diagnostics":{}')), /diagnostics/);
});

test("event fields: id string, integer seq >= 0, phase and message strings, progress in [0,1]; errors name the field", () => {
  const e = (body: string) => parseItem(`{${body}}`);
  assert.match(bad(e('"seq":0,"phase":"p","message":"m"')), /id/);
  assert.match(bad(e('"id":"a","phase":"p","message":"m"')), /seq/);
  assert.match(bad(e('"id":"a","seq":-1,"phase":"p","message":"m"')), /seq/);
  assert.match(bad(e('"id":"a","seq":1.5,"phase":"p","message":"m"')), /seq/);
  assert.match(bad(e('"id":"a","seq":"0","phase":"p","message":"m"')), /seq/);
  assert.match(bad(e('"id":"a","seq":0,"message":"m"')), /phase/);
  assert.match(bad(e('"id":"a","seq":0,"phase":2,"message":"m"')), /phase/);
  assert.match(bad(e('"id":"a","seq":0,"phase":"p"')), /message/);
  assert.match(bad(e('"id":"a","seq":0,"phase":"p","message":null')), /message/);
});

test("progress range: 0 and 1 are valid, outside [0,1] or non-number is an error naming progress", () => {
  const e = (p: string) => parseItem(`{"id":"a","seq":0,"phase":"p","message":"m","progress":${p}}`);
  assert.equal(goodItem(e("0")).id, "a");
  assert.equal(goodItem(e("1")).id, "a");
  assert.equal((goodItem(e("0.25")) as JobEvent).progress, 0.25);
  for (const p of ["-0.01", "1.01", "2", '"0.5"', "null"]) assert.match(bad(e(p)), /progress/, p);
});

test("an event with ok that is not boolean is treated as an event (needs seq)", () => {
  assert.match(bad(parseItem('{"id":"a","ok":"yes","outputs":[],"diagnostics":[]}')), /seq|phase|message|ok/);
});
