// Tests for tauriFsPort (issue #91). The plugin's command names are not part of the contract, so these assert only
// what the contract states: paths outside the root are refused before any IPC call, and a normal relative path
// reaches the IPC layer joined under the root.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { webcrypto } from "node:crypto";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { tauriFsPort } from "./tauri-workspace.ts";

const ROOT = "C:/work/space";
const slashes = (s: string) => s.replace(/\\\\/g, "/").replace(/\\/g, "/");

let calls: { cmd: string; payload: string }[] = [];

beforeAll(() => {
  // mockIPC needs window.crypto.getRandomValues; make sure the jsdom window has one.
  if (!(globalThis as any).window?.crypto?.getRandomValues) {
    Object.defineProperty((globalThis as any).window ?? globalThis, "crypto", { value: webcrypto, configurable: true });
  }
});
afterEach(() => { clearMocks(); calls = []; });

const install = () => mockIPC((cmd, args) => { calls.push({ cmd, payload: JSON.stringify(args ?? null) }); return undefined as any; });

const ops: [string, (p: ReturnType<typeof tauriFsPort>, path: string) => Promise<unknown>][] = [
  ["readText", (p, path) => p.readText(path)],
  ["readDir", (p, path) => p.readDir(path)],
  ["writeFile", (p, path) => p.writeFile(path, new Uint8Array([1, 2, 3]))],
];

describe("tauriFsPort refuses paths outside the root before any IPC call", () => {
  const bad: [string, string][] = [["a '..' path", ".."], ["a nested '..' path", "foundry/../../x"], ["an absolute path", "/etc/x"], ["a drive path", "D:/x"]];
  for (const [opName, op] of ops) {
    for (const [label, path] of bad) {
      it(`${opName}: ${label}`, async () => {
        install();
        const err = await op(tauriFsPort(ROOT), path).then(() => undefined, (e: unknown) => e as Error);
        expect(err).toBeInstanceOf(Error);
        expect(err!.message).toContain(path);
        expect(calls).toEqual([]);
      });
    }
  }
  for (const [opName, op] of ops.filter(([n]) => n !== "readDir")) {
    it(`${opName}: an empty path`, async () => {
      install();
      const err = await op(tauriFsPort(ROOT), "").then(() => undefined, (e: unknown) => e as Error);
      expect(err).toBeInstanceOf(Error);
      expect(calls).toEqual([]);
    });
  }
});

describe("tauriFsPort joins a relative path under the root", () => {
  for (const [opName, op] of ops) {
    it(`${opName}: the IPC payload carries root + relative path`, async () => {
      install();
      await op(tauriFsPort(ROOT), "foundry/parts/stem.yaml").catch(() => undefined); // the mock's reply shape is unknown; only the request matters
      expect(calls.length).toBeGreaterThan(0);
      // The plugin sends a write path in an IPC header, which mockIPC cannot see (arbiter ruling, #91): for a write, a write call is all that is observable here.
      if (opName === "writeFile") expect(calls.some((c) => c.cmd.includes("write_file"))).toBe(true);
      else expect(calls.some((c) => slashes(c.payload).includes(`${ROOT}/foundry/parts/stem.yaml`))).toBe(true);
    });
  }
});
