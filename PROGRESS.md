# Progress

## Status: M0 and M1 done. Next: M2 (place and expand)

Scope note: the owner asked for no UI and no packaging work, so M5 (Bun packaging) and M6 (Tauri) are off the table for now. M2 to M4 and M7 are not.

### M0 (done)
- Expression files moved to `src/core/`; `npm run typecheck` is clean under strict TypeScript.
- The Peggy grammar test runs and passes.
- `src/core/expr.parser.js` is generated from `expr.peggy` so the pure core can parse without file access.
  Regenerate with `npx tsx tools/gen-grammar.ts`. A test fails if it is stale.

### M1 (done)
- `src/core/project.ts` loads YAML text and validates it against the schema (schema passed in; core reads no files).
- `src/core/units.ts` checks length / ratio types (literal 0 adapts). `x_height + 10` is rejected.
- `src/core/merge.ts` flattens the layer stack in the three passes of SPEC section 3: `prev`, `useGlyph`, part swapping and filter merging.
- `src/core/resolve.ts` evaluates tokens, params, sides and filter arguments; cycles print their path; all problems are reported.
- `src/core/explain.ts` plus `tools/explain.ts`: `npx tsx tools/explain.ts n width --master bold`.
- `fixtures/resolve.yaml` passes for every case. Tests also cover `useGlyph`, part swapping and filter merge (SPEC 11.6, partly).
- `npm test` (42 tests), `npm run typecheck` and `npm run check` all pass.

### Notes
- Contract change: `Source` gained `usesPrev`, and `below` now always points at the layer underneath (used by `explain`). No schema change.
- Not yet evaluated: glyph `use[].with`, `at`, `anchors`, `advance` and part param defaults. They need port references (`left.base_right.x`), which arrive with M2 (place).
- Cross-document checks still live in `tools/check.ts`; core `load` does schema validation only. `matches()` is duplicated in both.
- Not done from before: `terminal` and two-ended `attach` (M2), drawing quality is rough, `a` joins need work.

### Open questions
- The owner asked for `toolcrib/contributing/test_first.md` to be copied in as standing policy. The file was not found. Waiting for its path.
