# Progress

## Status: M0 and M1 done.

All open work, decisions and next steps live in GitHub issues, not in this file: https://github.com/escape-llc/typemason/issues . This file records only what is done. Current order: #11 (bind and located diagnostics), #12 (trig functions), #13 (new parts), then #14 (M2), #15 (M3), #16 (M4). #17 (M5) and #18 (M6) are on hold; #19 is M7.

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

### Expression functions (issue #12, done)
- Added `sin`, `cos`, `atan2`, `hypot`, `sqrt` (SPEC section 4). Tests in `src/core/trig.test.ts`, written first by an independent author; 4 mutation proofs all caught. An empty argument list now parses so `sin()` reports an arity error naming the function.

### New Part descriptors (issue #13, done as descriptors)
- Added `ascender`, `descender`, `arm`, `leg`, `spine`, closed `bowl`, `link`, `loop` (`parts/strokes.yaml`) and `serif`, `finial`, `ear`, `spur`, `tail`, `tittle` (`parts/ends.yaml`). The old open `bowl` is now `cup` (`glyphs/a.yaml` updated). `diagonal` gained `apex` and `vertex` ports.
- Port directions on `arm` and `leg` use `atan2`. `npm run check` passes (22 Parts). **The shapes are unproven:** nothing renders until M2, so no proof image exists yet. Known limits: `shape` is straight-edged, so bracketed serifs and round tittles are chamfered polygons; `serif` with `bracket: 0` makes coincident points. SPEC section 13 no longer lists serifs as out of scope.

### Notes
- Contract change: `Source` gained `usesPrev`, and `below` now always points at the layer underneath (used by `explain`). No schema change.

### Process
- Standing policies adopted: `contributing/TEST_FIRST.md`, `WORKFLOW.md`, `SESSION_SUMMARIES.md` (see AGENTS.md).
- **Independent review of M0/M1 (issue #9): done.** `src/core/resolve.test.ts` was written by the implementing session. A separate test author, who never read the implementation, wrote `src/core/independent.test.ts` (33 tests: 31 run, 2 todo) from SPEC.md and the fixtures. It found one real defect: a param sharing a token's name was accepted by the core (SPEC section 4 forbids it; only `tools/check.ts` caught it). Fixed in `resolve.ts`. One type-only edit (`!` on array indexing) was made to the test file by the arbiter so it typechecks; no expectation changed.
- Mutation proofs (5): pass order swapped (4 tests fail), length+ratio allowed (6), `prev` not substituted (26), clash check removed (1), params/tokens scope order swapped (survives: equivalent now that a clash is an error).
