# Progress

## Status: M0 and M1 done.

All open work, decisions and next steps live in GitHub issues, not in this file: https://github.com/escape-llc/typemason/issues . This file records only what is done. Current order: #11 (bind and located diagnostics), #12 (trig functions), #13 (new parts), then #14 (M2), #15 (M3), #16 (M4). #17 (M5) and #18 (M6) are on hold; #19 is M7.

Scope note: the owner asked for no UI and no packaging work, so M5 (Bun packaging) and M6 (Tauri) are off the table for now. M2 to M4 and M7 are not.

### Trim, stage 1 (issue #56, engine done)
- New optional Glyph `use` key `trim`: a list of `{ end, to: <instance>.<left|right> }` that re-cuts an end of a straight stroke along a side rail of another straight stroke (T-joins and miters). Schema key added (additive, `apiVersion` stays `v1alpha1`); SPEC section 6 has the rule; `place` carries it on the stroke and `expand` applies it. Tests: `src/core/trim.test.ts`, `fixtures/trim-invalid.yaml`. Law P19. Applied to the `seven` diagonal (its top is trimmed to the bar underside, the `hairline / 40` fudge is gone and the outer edge meets the bar corner exactly). Tried and left unchanged after viewing proofs: four, K, k, Y, y, Z (see issue #56); `two` is a spline (curves are stage 2).
- `trim` stage 1b: optional `reach: segment|line` on a trim entry (`line` treats the target rail as infinite, dropping only the range error), and `to` may be a flat line `{ x: <length> }` or `{ y: <length> }`. Additive, `apiVersion` stays `v1alpha1`; SPEC section 6; law P20. Tests: `src/core/trim-reach.test.ts`, `fixtures/trim-reach-invalid.yaml`. Not yet applied to glyphs (4, Y, K, k, 1 next; issue #56).

### Workspace manager (issue #47, done)
- `src/core/workspace.ts` (pure: `Layout`, `Workspace`, `MemoryWorkspace`) and `tools/node-workspace.ts` (`NodeWorkspace`). `tools/foundry.ts` is gone. `check.ts`, `explain.ts` and `proof.ts` take a workspace root (default: the current folder) and read and write only through the workspace; proof output lands under `<root>/build`. An explicit proof outdir is relative to the root. SPEC sections 1 and 14 describe it.

### Foundry folder (done)
- The sample YAML moved under `foundry/` (`parts/ filters/ glyphs/ flavors/ fonts/`). (Reading it is now done by the workspace, see above.) SPEC section 1 describes it. Diagnostic paths are unchanged (`parts/stem.yaml`), since they are relative to the foundry.

### Glyphs batch A and the `straight` font (issue #43, done)
- 29 new glyphs from existing Parts, YAML only: capitals E F I L T A K M N V W X Y Z; lowercase i l k w x y z; digits 1 4 7 (`one four seven`); `. : ! - _` (`period colon exclam hyphen underscore`).
- New Font `foundry/fonts/straight.yaml` ("Typemason Straight"): `.notdef`, `space`, H, v, those 29, plus `e`. It shares the glyph documents with `first-slice` (`first-slice.yaml` is unchanged). `e` is only there because the shared `bold` and `bold-condensed` flavors have rules that must match some glyph in each Font.
- `tools/proof.ts` renders every Font (`--font <name>` for one). The standard output is the stacked page `build/<font>/index.html` (all masters one under another) plus `build/index.html`; the per-master SVGs are its supporting files. An explicit outdir still means one Font's `<master>.svg` files. Tests in `tools/proof-index.test.ts`, including F01 for the straight font.
- Weak shapes: see the PR description (`K`/`k` joint, `1` flag, `y`).

### Glyphs batch B and the `round` font (issue #44, done)
- 16 new glyphs from existing Parts, YAML only: lowercase b c d g h m p q r u; capitals B D P R; digits 0 8 (`zero eight`).
- New Font `foundry/fonts/round.yaml` ("Typemason Round"): `.notdef`, `space`, O o n a e s, the 16 above, plus `v`. `v` is only there because the shared `bold` and `condensed` flavors have rules that name it.
- b d p q are a ring plus a stem; B D P R use `bowl`; g is the double-story form (ring, `ear`, `link`, `loop`). F01 for the round font: `src/core/round-font.test.ts`.
- Weak shapes: `u` has a small notch where the curve leaves the stem, `g` has a lumpy link, `m` and `r` get awkward in bold-condensed.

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

### Bind and located diagnostics (issue #11, implemented; tests by an independent author)
- New `src/core/bind.ts` and `bound.ts`: `bind(project, font)` / `bindAll(project)` check names, references, ports, shadowing, cycles, `prev`, filters, axes and the units of tokens, params, sides and filter args, per glyph and master. A Font with no errors gives a deep-frozen `Bound`; `merge`, `resolve`, `explain` and `resolveGlyph` throw `NotBoundError` for anything else. Limited L3: units of `use[].with`, `at`, `anchors`, `advance`, Part geometry and port fields wait for M2.
- Every diagnostic is `{ severity, span, doc, path, text, message }` with a 1-based, end-exclusive span from the `yaml` ranges (UTF-16 columns, BOM not a column, CRLF one break); `format` prints `file:line:col: error|warning: Kind/name path (value): reason`. Output is sorted and de-duplicated. `Source` now carries `span, doc, path, text`.
- Owner decisions folded in: a rule param the glyph does not declare is an error; a smooth join needs `dir` on both ports; bind is per Font. `tools/check.ts` is now a thin reader over `load` and `bindAll`; all its old checks live in core. New: unused Part and Flavor warnings (the sample has 16, so `npm run check` prints them).
- Contract change: `Diagnostic` and `Source` changed shape (above); `merge(bound, glyph, master)`, `resolve(bound, merged)`, `explain(bound, glyph, name, master)` lose the font argument. No schema change, no `apiVersion` bump.
- Step 3 dispute, settled by the arbiter: `bind.test.ts` expected no unused-Part warning for `Part/bowl`, but since #13 the closed `bowl` is unused (`a` uses `cup`), so SPEC section 10 is right and the test list was fixed. Mutation proofs: no freeze (1 failed), any object accepted (66), column 0-based (148), localeCompare sort (3), no copy (0 failed, a real gap, fixed with a new test, now 1). The compile-time half of the Bound rule is `bound.types.test.ts`.

### M2a: static bind typing (issue #31, implemented)
- `src/core/bind.ts` now types `use[].with` (against each Part param's declared type; knot lists check `at`, `dir`, `width`), `at`, `anchors`, `advance`, port references and every Part's geometry (lines, curves, rings, shapes, ports, param defaults, tension). Every Part is typed against each master's merged tokens whether or not a glyph uses it. Port references are checked for the instance, the port and the field (`.dir`, `.width` only where the port has them); `join: smooth` needs exactly one attach and `dir` on both ports; a bare negative `tension` and a bare-literal ring with `side * 2 >= width` are errors. No constant folding; value checks stay in `place`. Messages for a bad port reference now say which port or field is missing.
- Tests: `src/core/bind-typing.test.ts` (85 tests, written first by an independent author). Laws B03, B04, B06 updated in `docs/LAWS.md`; SPEC section 2 describes the typing. No schema change.

### M2d: proof SVG and cross-master compatibility (issue #34, done)
- New `src/core/proof.ts` (`renderProof`, pure) and `tools/proof.ts` (`npm run proof [foundry-dir] [outdir]`): one SVG per master with all glyphs, guide lines (baseline, x-height, cap height, ascender, descender from the master's merged tokens), overshoot bands, origin ticks and advance lines. Default output `build/<font-name>/proof/<master>.svg` (git-ignored); an explicit outdir gets the files directly. Advance is the rightmost x until M3.
- Fill is `nonzero`, not `evenodd`: with evenodd the crossing strokes of H and a showed white holes at their overlaps (seen in the rendered proof). Counters still show as holes because expand winds them opposite.
- Tests: `src/core/proof.test.ts` (17) and `tools/proof.test.ts` (4), written first by an independent author. Laws F01 and F02 are covered. No schema change.

### M3a: space (issue #48, done)
- New `src/core/space.ts`: `space(bound, outline) -> { spaced?, diagnostics }`. Shifts the outline to its left sidebearing using the true curve extremes, sets the advance (or keeps an `advance` glyph where it is), rounds once half up, evaluates anchors. Tests: `src/core/space.test.ts` (25 tests, independent author). Laws P14-P18. Port-based anchors are an error for now (issue #52).
- The proof (`tools/proof.ts`, `renderProof`) now draws each glyph at its real advance (`ProofInput.gap`, 0 from the tool; omitted keeps the 0.1 em bounding-box layout).

### M3b: export (issue #55, implemented)
- New `src/core/build.ts` (`buildFont`: the place, expand, space loop moved out of the proof; `tools/proof.ts` calls it and its output is byte-identical) and `src/core/export.ts` (`exportFont`: UFO 3 per master and a format 4.1 designspace, with a small deterministic plist writer). `tools/export.ts` and `npm run export -- [root] [--font name]` write them under `build/<font>/`. Laws E01-E05; SPEC section 9 gained the file set and glif conventions. Tests: `src/core/export.test.ts` (54, independent author) and `tools/export.test.ts` (wiring only). fontc and fontmake were run by hand on the `straight` output; the M4 build step itself is not part of this.

### M2c: expand and Part fixes (issue #33, done)
- New `src/core/expand.ts`: `expand(skeleton) -> { outline?, diagnostics }`. Open strokes (2n segments, square or flat cut), rings (outer ccw, counter cw), shapes; handle rule per SPEC section 6; all errors reported with doc, path and span. `Stroke` gained `geometry: "line" | "curve"` (segment type follows it, not tension) and `source?`; `Shape` gained `source?`. Laws P05-P10 and P12 are covered by `src/core/expand.test.ts` (55 tests, written first by an independent author); P11 and P13 wait for `place` (M2b).
- Part fixes: `terminal` and `spur` point lists reversed to counterclockwise; `crossbar.start` dir 180 to 0 (a port `dir` is the stroke's heading); `arm.rise` has no default. Serif, tittle, ear, finial and link ports were checked against the same rule and need no change. SPEC sections 2, 5, 6, 13 and `docs/LAWS.md` (P09-P13) updated.

### M2b: place (issue #32, done)
- New `src/core/place.ts`: `place(bound, glyph, master) -> { skeleton?, diagnostics }`. Merges and resolves the glyph, then evaluates and places each `use` instance in order (flip, rotate or similarity, translate), records every instance's ports for later `at`, `with` and `attach`, and emits strokes (lines, curves, closed four-knot rings) and shapes, each with its `source`. Directions are rounded to 9 decimals and reduced to [0, 360); nothing else is rounded. All problems are reported at the glyph's `use` entry. Throws `NotBoundError` for a non-Bound.
- Tests: `src/core/place.test.ts` (39 tests, written first by an independent author). Laws P01-P04, P11 and P13 are covered. SPEC section 5 gained the flip, two-attach and error-location rules. No schema change.

### Glyph polish (issue #49 owner review, done in foundry YAML only)
- `four`, `seven`: the diagonal's run is solved from the flat cap's width so its outer top corner lands exactly on the stem's right edge (4) or the bar's right end (7). `u`, `c`: now one spline each (continuous curve at the bottom left; short turned terminal instead of a slab). `g`: spline link buried in the loop top, short tapered ear. `i`: the dot stays at or below the ascender.

### Specimen and compile (issue #59, done)
- `npm run compile` (`tools/compile.ts`, `tools/compile-lib.ts`): export (now shared as `tools/export-lib.ts`), fontc via `uvx`, then the proof pages. Per-font page gets a Specimen (text area, axis and size sliders) set in the compiled variable font; the font index marks it. Builder: `src/core/specimen.ts`. Checked in Edge headless for straight and round, and bold outlines compared with the UFO masters through fontTools. No schema change.

### Notes
- Contract change: `Source` gained `usesPrev`, and `below` now always points at the layer underneath (used by `explain`). No schema change.

### Process
- Standing policies adopted: `contributing/TEST_FIRST.md`, `WORKFLOW.md`, `SESSION_SUMMARIES.md` (see AGENTS.md).
- **Independent review of M0/M1 (issue #9): done.** `src/core/resolve.test.ts` was written by the implementing session. A separate test author, who never read the implementation, wrote `src/core/independent.test.ts` (33 tests: 31 run, 2 todo) from SPEC.md and the fixtures. It found one real defect: a param sharing a token's name was accepted by the core (SPEC section 4 forbids it; only `tools/check.ts` caught it). Fixed in `resolve.ts`. One type-only edit (`!` on array indexing) was made to the test file by the arbiter so it typechecks; no expectation changed.
- Mutation proofs (5): pass order swapped (4 tests fail), length+ratio allowed (6), `prev` not substituted (26), clash check removed (1), params/tokens scope order swapped (survives: equivalent now that a clash is an error).

### Workspace settings (issue #58, done)
- `src/core/settings.ts`: zod schema, `Settings`, `defaultSettings`, `parseSettings(text, path)` (strict, all problems reported, dotted paths). `Layout.settingsFile` and `Workspace.readSettings()` on `MemoryWorkspace` and `NodeWorkspace`. `tools/settings-backend.ts`: `backendCommand(...)` builds the fontc or fontmake argv. New dependency: `zod`. SPEC section 14 has the rules. The compile tool that uses it is separate.
### Parts arc and hook (issue #45, done)
- oundry/parts/arcs.yaml: rc (circular arc, 5 knots, its own exact-circle tension from sweep; sweep 0 or beyond 360 is an error) and hook (stem turning into a curved foot). YAML only, no schema or engine change. Tests: src/core/arcs.test.ts.

### Taper and elliptical arc (issue #64, done)
- `foundry/parts/arcs.yaml`: `arc` gains `tail` (length, default weight: width runs evenly from weight to tail over the 5 knots) and `squash` (ratio, default 1: horizontal radius = squash * radius, direction is the ellipse tangent). Defaults reproduce the old arc exactly. squash 0 or below is an error naming Part/arc, raised by guard terms in k0 (`0 / squash`, `0 * sqrt(squash)`). YAML only, no schema or engine change. Tests: `src/core/arcs-shape.test.ts`.

### Glyphs batch C (issue #45, done)
- Font `arcs` (`foundry/fonts/arcs.yaml`): C G S U f t j J ? ( ) { } 2 3 5 6 9 & @ ~, built with the `arc` and `hook` Parts, splines and rings. F01 test: `src/core/arcs-font.test.ts`. Weak spots in bold-condensed: 2, 5, & and @ have small kinks or tight counters; 3 and the braces and parentheses do not condense (fixed-radius arcs). No schema or Part change.
- Arc glyph polish (issue #64): `three`, `question`, `parenleft`, `parenright`, `braceleft`, `braceright` and `asciitilde` now take a `width` param (their `form` label changed to one the condensed flavor narrows: round, straight or mixed) and squash their arcs to it, so they narrow in condensed masters while keeping height. Tapered ends (`tail`): 3 cusps, question-mark top, tilde ends. Braces are squashed only (a tapered cusp looked lumpy in bold). YAML only.

### Font metadata (issue #41, done)
- Optional Font fields `copyright`, `trademark`, `description`, `designer`, `designerUrl`, `manufacturer`, `license`, `licenseUrl` (and the existing `vendorId`) are written to every master's `fontinfo.plist`. Empty strings are schema errors (`minLength: 1`). SPEC sections 1 and 9, LAWS E15, tests `src/core/font-metadata.test.ts`, fixture `fixtures/font-metadata-invalid.yaml`. No `apiVersion` change.

### Z and z miters (issue #49, done)
- `Z` and `z` (font `straight`): the diagonal's `run` and `foot` are solved from the bar width so its outer top-right and bottom-left corners land exactly on the bars' end corners (the 7's technique, mirrored), and both ends are trimmed flush to the bars with `trim`. The notch at the bar ends is gone in all four masters. Glyph YAML only; no schema, Part or test change.
