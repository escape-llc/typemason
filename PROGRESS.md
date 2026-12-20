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
- A flavor rule that sets a param the glyph never declares is silently dropped by `merge`; `tools/check.ts` reports it, the core does not. SPEC is silent. Two todo tests in `independent.test.ts` wait on a ruling. Recommendation: make it an error in `merge` (AGENTS.md rule 7, errors are an interface).

### Process
- Standing policies adopted: `contributing/TEST_FIRST.md`, `WORKFLOW.md`, `SESSION_SUMMARIES.md` (see AGENTS.md).
- **Independent review of M0/M1 (issue #9): done.** `src/core/resolve.test.ts` was written by the implementing session. A separate test author, who never read the implementation, wrote `src/core/independent.test.ts` (33 tests: 31 run, 2 todo) from SPEC.md and the fixtures. It found one real defect: a param sharing a token's name was accepted by the core (SPEC section 4 forbids it; only `tools/check.ts` caught it). Fixed in `resolve.ts`. One type-only edit (`!` on array indexing) was made to the test file by the arbiter so it typechecks; no expectation changed.
- Mutation proofs (5): pass order swapped (4 tests fail), length+ratio allowed (6), `prev` not substituted (26), clash check removed (1), params/tokens scope order swapped (survives: equivalent now that a clash is an error).
- Not covered: glyph `advance` is not in the resolved values, so its length rule waits for M2.
- Next: M2 (place and expand). Needs a contract and a source audit first (TEST_FIRST step 0 and 0b).
