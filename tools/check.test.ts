import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = (dir: string) => {
  const r = spawnSync(process.execPath, [...process.execArgv, join(root, "tools/check.ts"), dir], { encoding: "utf8" });
  return { status: r.status, out: r.stdout + r.stderr };
};

test("the sample sources are valid", () => { const r = run(join(root, "foundry")); assert.equal(r.status, 0, r.out); });

for (const c of parse(readFileSync(join(root, "fixtures/invalid.yaml"), "utf8")))
  test(`${c.file}: ${c.message}`, () => {
    const dir = mkdtempSync(join(tmpdir(), "font-"));
    try {
      for (const d of ["parts", "filters", "glyphs", "flavors", "fonts"]) cpSync(join(root, "foundry", d), join(dir, d), { recursive: true });
      const edit = (file: string, from: string, to: string) => {
        const src = readFileSync(join(dir, file), "utf8");
        assert.ok(src.includes(from), `fixture is stale: "${from}" is not in ${file}`);
        writeFileSync(join(dir, file), src.replace(from, to));
      };
      edit(c.file, c.replace, c.by);
      if (c.font) edit("fonts/first-slice.yaml", "layers: [base, grotesque]", `layers: ${c.font}`);
      const r = run(dir);
      assert.equal(r.status, 1, r.out);
      assert.ok(r.out.includes(c.message), r.out);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
