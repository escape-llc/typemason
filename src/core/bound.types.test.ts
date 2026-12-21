// Law B02, compile-time half: nothing that runs accepts an unbound project. The runtime half is in bind.test.ts.
// `tsc --noEmit` fails if a @ts-expect-error below stops being an error, i.e. if the guard is loosened.
import { test } from "node:test";
import assert from "node:assert/strict";
import { NotBoundError, explain, merge, resolve, resolveGlyph } from "./index.ts";
import type { Project } from "./index.ts";

const project = { docs: [] } as unknown as Project;

test("B02: a Project is a type error where a Bound is required", () => {
  const run = () => {
    // @ts-expect-error a Project is not a Bound
    merge(project, "n", "bold");
    // @ts-expect-error a Project is not a Bound
    resolve(project, {} as never);
    // @ts-expect-error a Project is not a Bound
    explain(project, "n", "width", "bold");
    // @ts-expect-error a Project is not a Bound
    resolveGlyph(project, "n", "bold");
  };
  assert.throws(run, NotBoundError); // and at runtime the first call throws
});
