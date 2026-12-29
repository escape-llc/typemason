# Register of laws

The register `contributing/TEST_FIRST.md` asks for. Each entry is a law the code must obey and its source outside the code. Coverage says whether a test checks the law:
- **law**: a test checks it generally (property test, exhaustive sweep, or a loop over every real instance).
- **example**: only hand-picked examples.
- **none**: no test checks it.

A law covered by **example** or **none** is a backlog item: when it gets an issue, put the number in the Backlog column. A test author who adds a law test updates Coverage in the same PR. A source of "the code does this" does not count; such pinned behaviour is listed under [Narration only](#narration-only-not-laws).

Every PR that changes what a law covers edits this file. Step 0 of a change lists the applicable law IDs in the issue (`Laws: E01, M02`).

Started 2026-12-20 from SPEC.md, AGENTS.md and the contracts of issues #11 and #12. Coverage was judged from the test names in `src/core/*.test.ts` and `tools/check.test.ts`; verify against the tests before relying on a row.

## Expressions and units (`src/core/expr.*`, `units.ts`)

| ID | Object | Law | Source outside the code | Coverage | Backlog |
|---|---|---|---|---|---|
| E01 | `evalTyped` | length ± ratio is an error unless the ratio is a literal 0; same-type sums keep the type | SPEC §4 table; `fixtures/resolve.yaml` (`x_height + 10`) | example | |
| E02 | `evalTyped` | length × ratio and length ÷ ratio are lengths; length ÷ length is a ratio | SPEC §4 table | example | |
| E03 | `evalTyped` | length × length and ratio ÷ length are errors | SPEC §4 table | example | |
| E04 | `evalTyped` | A literal 0 adapts to either unit | SPEC §4 | example | |
| E05 | `min` `max` `clamp` `lerp` | Arguments share a type; `lerp`'s third argument is a ratio | SPEC §4 table | example | |
| E06 | `sin` `cos` | Angle in degrees (a ratio) gives a ratio; `sin(180)` is 0 and `cos(60)` is 0.5 exactly | Trigonometry; issue #12 ruling (9-decimal rounding) | example (standard angles) | |
| E07 | `sin` `cos` | sin² + cos² = 1 within rounding, any angle | Pythagorean identity | none | |
| E08 | `atan2` | Result is an angle in (-180, 180]; `atan2(0, 0)` is an error; both arguments share a type | Definition of atan2; issue #12 | example | |
| E09 | `hypot` | Never negative, symmetric, keeps the unit; `hypot(3, 4)` is 5 | Pythagoras; issue #12 | example | |
| E10 | `sqrt` | Ratio only; negative is an error | Definition; issue #12 | example | |
| E11 | all functions | Results are rounded to 9 decimals so every JS engine gives the same value | Issue #12 ruling; AGENTS rule 8 | example | |
| E12 | `nonlinear` | An expression that does not move linearly with a varying token is flagged; trig is always nonlinear | SPEC §10 warnings; issue #12 | example | |
| E13 | grammar | `expr.parser.js` is exactly what `expr.peggy` generates | Generated-file rule (M0) | law (stale-parser test) | |
| E14 | evaluator | Division by zero is an error, never Infinity | Arithmetic; AGENTS rule 7 | example | |

## Merge and resolve (`merge.ts`, `resolve.ts`)

| ID | Object | Law | Source outside the code | Coverage | Backlog |
|---|---|---|---|---|---|
| M01 | `merge` | Values are set in three passes (font-wide, label rules, `matchNames` rules), each in stack order; later beats earlier and specific beats general | SPEC §3 | example | |
| M02 | `merge` | `prev` is the lower layer's expression, substituted at merge time | SPEC §3 | example | |
| M03 | `resolve` | A param may not share a token's name; scope is params then tokens | SPEC §4 | example | |
| M04 | `resolve` | A dependency cycle is an error that prints its path | SPEC §4 | example | |
| M05 | `resolve` | The five required tokens (`x_height`, `cap_height`, `ascender`, `descender`, `line_gap`) must be lengths | SPEC §9 (metrics) and §4 | example | |
| M06 | `useGlyph`, `parts` | Swapping a part or drawing a glyph with another's structure follows the merge rules | SPEC §3, §11.6 | example | |
| M07 | `resolve` | All problems are reported, not just the first | AGENTS rule 7; SPEC §10 | example | |

## Bind and diagnostics (`bind.ts`, `bound.ts`, `project.ts`; issue #11)

| ID | Object | Law | Source outside the code | Coverage | Backlog |
|---|---|---|---|---|---|
| B01 (L1) | `Diagnostic` | The text at `[line:col, endLine:endCol)` of the source file contains the reported value text; lines and columns are 1-based, columns UTF-16, end exclusive | Definition of a span; issue #11 | law (`spans.test.ts`: 6 scalar styles x 3 error kinds x 4 encodings against an independent oracle) | |
| B02 (L2) | `merge` `resolve` `explain` `resolveGlyph` | None accepts anything that did not come from `bind` | Owner ruling "everything should bind before it can be run" | law (`bind.test.ts`: forged, copied, proxied and cloned values all throw; `bound.types.test.ts`: a Project is a compile-time error) | |
| B03 (L3) | `bind` | Any input `resolve` rejects for a name, reference, port or unit reason is already rejected by `bind`. `at`, `with`, `anchors`, `advance`, port references and Part geometry are typed since M2a; limited to the expressions typed there (bind does not fold constants, so value-dependent errors stay in `place`) | Owner ruling; issue #11; contract #14 section 2 | law, limited (`bind.test.ts`: 63 mutations of the sample; `bind-typing.test.ts`: 22 Part mutations, one per Part, and about 40 glyph-scope mutations, each caught at bind, plus controls that bind and then resolve clean in all four masters) | #14, #31 |
| B04 (L4) | diagnostics | Sorted by file, line, column, message, de-duplicated; same input gives byte-identical output | SPEC §11.3; AGENTS rule 8 | law (`bind.test.ts`: sorted lists on several inputs, byte-identical twice; `bind-typing.test.ts`: every typing error is reported once across masters and glyphs, sorted across files) | #31 |
| B05 | `bind` | An undeclared param in a flavor rule is an error | Owner decision, issue #11 | example (`bind.test.ts`) | |
| B06 | `bind` | `join: smooth` requires exactly one attach, and `dir` on both ports (a declared port that replaces an automatic one has a `dir` only if it declares it) | Owner ruling on tangency; contract #14 sections 2 and 3.2 | example (`bind.test.ts`, `bind-typing.test.ts`: zero, two and one attach, own and target port without `dir`, controls) | #14, #31 |

## Place and expand (SPEC §5 and §6; place done in M2b, expand in M2c)

| ID | Object | Law | Source outside the code | Coverage | Backlog |
|---|---|---|---|---|---|
| P01 | place | Order for one instance is flip, rotate, translate | SPEC §5 | `place.test.ts` | #14 |
| P02 | place | One `attach` makes the two ports meet; with `join: smooth` the part is first rotated so the port directions agree | SPEC §5 | `place.test.ts` | #14 |
| P03 | place | Two `attach`es apply a similarity transform: both ends land on their targets, interior knots follow it, widths do not change | SPEC §5 | `place.test.ts` | #14 |
| P04 | place | A two-ended attach does not constrain end tangents | Owner ruling (tangency) | `place.test.ts` | #14 |
| P05 | expand | Each knot gives one point per side at half its width along the normal | SPEC §6 | `expand.test.ts` | |
| P06 | expand | Handles are `tension` × the distance to the tangents' meeting point (at most d) when they meet ahead of both points (t > 0 and s > 0), else d ÷ 3 | SPEC §6 | `expand.test.ts` | |
| P07 | expand | Nothing is subdivided to fit a curve better | SPEC §6; AGENTS rule 5 | `expand.test.ts` | |
| P08 | expand | Outer contours run counterclockwise and counters clockwise, also after a flip | SPEC §6 | `expand.test.ts` | |
| P09 | expand | A flat cut makes the end edge horizontal while the sides keep their direction; a horizontal end (`abs(sin dir)` < 1e-3) is an error, never a fallback | SPEC §6; owner decision 2 (#14) | `expand.test.ts` | |
| P10 | expand | Segment type is structural: it follows the stroke's `geometry` (`line` or `curve`, rings are curves), never tension or widths; shapes and caps are lines | SPEC §6; owner decision 3 (#14), #33 ruling | `expand.test.ts` | |
| P11 | place | Widths never scale under a similarity | SPEC §5 | `place.test.ts` | #14 |
| P12 | expand | A ring gives its outer contour counterclockwise, then its counter clockwise, and a flipped ring still does | SPEC §6 | `expand.test.ts` | |
| P13 | place | A port's `dir` follows flip and rotation, declared ports included | SPEC §5 | `place.test.ts` | #14 |
| P14 | space | The extent uses the true extremes of cubic segments (the derivative solved), never control points | SPEC §8; issue #48 | `space.test.ts` | |
| P15 | space | The shift is dx = lsb - minX, applied to points, control points and anchors alike | SPEC §8; issue #48 | `space.test.ts` | |
| P16 | space | An `advance` leaves the outline and anchors where they are | SPEC §8; issue #48 | `space.test.ts` | |
| P17 | space | Rounding happens once, half up, from unrounded values (the advance from the unrounded sum); -0 is written as 0 | SPEC §8; issue #48 | `space.test.ts` | |
| P18 | space | Structure (contour ids, point counts, segment types) is untouched | SPEC §8; AGENTS rule 5; issue #48 | `space.test.ts` | |
| P19 | expand | A `trim` moves each side point of an end along its own rail to the target's named side rail (`t = cross(B - P, v) / cross(u, v)`); point count, segment types and order do not change; unusable trims (unknown or self target, curves, parallel, out of range, inverted, twice) are errors naming glyph, instance, end and master, all reported | SPEC §6 Trim; issue #56 | `trim.test.ts` | #56 |
| P20 | expand | A `trim` entry with `reach: line` treats the target rail as an infinite line (the range error is dropped, parallel, inversion, curve and double-trim errors stay); `to: { x: c }` or `{ y: c }` is a flat target, each side point sliding along its own rail to that line (`t = (c - P.y) / u.y` for `y`), with `c` evaluated per master, a stroke parallel to the line an error, and `reach` with a flat target an error; default `segment` is unchanged; structure does not change | SPEC §6 Trim (stage 1b); issue #56 | `trim-reach.test.ts` | #56 |
| P21 | expand | A `trim` entry with `sides: left` or `right` moves only that side point of the end (left/right of the stroke's own travel direction), the other stays where the end put it; `both` is the default; one end may carry two entries whose sides do not overlap, any overlap is the "trimmed twice" error; inversion is checked on the moved points; structure does not change; errors name glyph, instance, end, side and master, all reported; a bad `sides` value is a schema error | SPEC §6 Trim (stage 1c); issue #56 | `trim-sides.test.ts` | #56 |
| P22 | expand | A `trim` on an open `curve` stroke moves each side point of the end along its own line through the end knot's tangent to the target line (same `t` formulas as stage 1) and rebuilds that side's end segment by the SPEC §6 handle rule from the moved point with the unchanged tangent; all other points and handles are untouched; structure does not change; a straight stroke gives the stage 1 result; a moved point lies on the tangent ray of its old point; errors (closed, ring or shape; non-line target; parallel; out of range unless `reach: line`; trimmed twice; inversion = moving inward by the end-to-neighbour-knot distance or more) name glyph, instance, end, side and master, all reported; moving outward is allowed | SPEC §6 Trim (stage 2); issue #56 | `trim-curve.test.ts` | #56 |

## Export (`build.ts`, `export.ts`; SPEC §9; issue #55)

| ID | Object | Law | Source outside the code | Coverage | Backlog |
|---|---|---|---|---|---|
| E01 | export | Segment types map exactly: line gives one `line` point; curve gives `offcurve`, `offcurve`, `curve`; the last on-curve point is the contour start and is written once; no `smooth` | UFO 3 glif format 2; issue #55 item 5 and ruling 3, 4 | `export.test.ts` (E-glif 5) | |
| E02 | export | Contour order and point order are exactly the model's; overlapping contours stay separate | AGENTS rule 5; SPEC §9; issue #55 item 7 | `export.test.ts` (E-glif 5, E-overlap 7) | |
| E03 | export | Glif file names follow UFO 3 `userNameToFileName` (`A` to `A_.glif`, `.notdef` to `_notdef.glif`, `con` to `_con.glif`); names that collide (ignoring case) are an error on the Font naming both | UFO 3 specification; issue #55 ruling 6, 12 | `export.test.ts` (E-name 5, E-err 8) | |
| E04 | export | The same input gives byte-identical files: sorted paths, sorted plist keys, fixed indentation, `\n`, one trailing newline, no BOM | AGENTS rule 8; issue #55 item 2 and ruling 1, 2 | `export.test.ts` (E-out 2) | |
| E05 | export | Every master of a Font has the same contours, point types and glif files in the same order | AGENTS rule 5; F01 | `export.test.ts` (the sample foundry test) | |
| E15 | export | The optional Font fields `copyright`, `trademark`, `description`, `designer`, `designerUrl`, `manufacturer`, `license`, `licenseUrl` and `vendorId` are written to every master's `fontinfo.plist` under their UFO keys, XML-escaped, keys sorted; an absent field writes nothing; an empty string, or a `vendorId` that is not 4 printable ASCII characters, is an error naming the Font file, document and field | UFO 3 fontinfo key names; SPEC §9; issue #41 | `font-metadata.test.ts`, `fixtures/font-metadata-invalid.yaml` | |

## Fonts as a whole

| ID | Object | Law | Source outside the code | Coverage | Backlog |
|---|---|---|---|---|---|
| F01 | every glyph | All masters give the same contours, points and segment types in the same order | AGENTS rule 5; SPEC §11 | `src/core/proof.test.ts` (10 glyphs x 4 masters, plus a negative control); `tools/proof-index.test.ts` (every glyph of the `straight` font x 4 masters) | |
| F02 | pipeline | The same input gives byte-identical output | AGENTS rule 8 | `src/core/proof.test.ts` (renderProof, load to render), `tools/proof.test.ts` (files) | |
| F03 | sources | Nothing absolute in sources except `upm` | AGENTS rule 6 | none (the checker does not look for raw coordinates) | |
| F04 | `Part` descriptors | Every document validates against the schema and every name, port and function it uses exists | `schema/`; `tools/check.ts` | law (`npm run check` over every real document; `tools/check.test.ts` cases) | |
| F05 | proof | A rendered proof exists and has been looked at after any geometry change | AGENTS rule 10 | none (a human step) | |
| F06 | `inspectGlyph` | An instance's `pointCount` and `segmentTypes` are the same in every master; inspecting never changes what `buildFont` produces | AGENTS rule 5; SPEC §8.1 | law (`inspect.test.ts`, all four masters; buildFont byte comparison) | |
| F07 | `inspectFont` | Per glyph and master the diagnostics are exactly what `place`, `expand` and `space` report; a glyph is `error` iff some master is; one bad glyph never stops the others; inspecting never changes what `buildFont` produces | Issue #83; SPEC §8.1 | law (`inspect-font.test.ts`: hand counts, loop over every glyph and master, buildFont byte comparison) | |
| F08 | `space`, `inspectGlyph` | An anchor `id.port.x` (or `.y`, `.dir`, `.width`) equals the placed port value (after flip, `at`, `attach`), shifted by spacing like a token anchor; glyphs without port anchors export unchanged | SPEC §8; issue #52 | law (`anchor-ports.test.ts`, hand arithmetic, all four masters) | |

## Jobs (`src/core/jobs.ts`, `tools/jobs.ts`; SPEC §14.1; issue #84)

| ID | Object | Law | Source outside the code | Coverage | Backlog |
|---|---|---|---|---|---|
| J01 | job runner | Every job ends with exactly one `JobResult`, last. Event `seq` runs 0,1,2,... and `progress` stays in [0,1] and never decreases. A throwing handler, an unknown kind or a duplicate live id gives `ok:false`, never a rejection. `cancel` of a live job gives `cancelled:true`, `ok:false`; of an unknown or finished id gives false | SPEC §14.1; issue #84 contract | `src/core/jobs.test.ts` | |
| J02 | Node jobs | `check`, `export` and `compile` report phases in order (check, export, build, proof), outputs as sorted workspace-relative paths of files that exist, and every failure as a diagnostic; a broken foundry stops after check. Results are plain JSON | SPEC §14.1; issue #84 contract | `tools/jobs.test.ts` | |

## App navigation (`src/app/navHistory.ts`; issue #122)

| ID | Object | Law | Source outside the code | Coverage | Backlog |
|---|---|---|---|---|---|
| N01 | `navigate`, `goBack`, `goForward` | `navigate` then `goBack` returns to the previous current location; `goBack` then `goForward` returns to the same history (inverses where defined) | owner choice (App navigation history); issue #122 | `navHistory.test.ts` | |
| N02 | `navigate` | `navigate` after going back drops every forward entry; `canGoForward` is then false | owner choice (App navigation history); issue #122 | `navHistory.test.ts` | |
| N03 | `navigate`, `sameLocation` | No two adjacent entries are the same location; navigating to the current location is a no-op (same object) | owner choice (App navigation history); issue #122 | `navHistory.test.ts` | |
| N04 | `NavHistory` | The history never exceeds `HISTORY_LIMIT` (100) entries and the index is always in range; no function mutates its input (the limit of 100 is unsourced, the arbiter's choice) | owner choice (App navigation history); issue #122 | `navHistory.test.ts` | |

## Corner knots (`place.ts`, `expand.ts`, `inspect.ts`; SPEC §5 and §6; issue #138)

| Id | Applies to | Law | Source | Test | Notes |
|---|---|---|---|---|---|
| K01 | `expand` | din = dir + in.turn, dout = dir + out.turn; τ = dout - din reduced to (-180, 180] | SPEC §6 Corner knots; issue #138 | `knot-corner.test.ts` | |
| K02 | `expand` | Every segment i→i+1 (centreline, both sides, either traversal) uses knot i's out side and knot i+1's in side | SPEC §6; issue #138 | `knot-corner.test.ts` | |
| K03 | `expand` | A side's tension is (knot, else stroke tension) × scale; the fallback scales whenever the knot has its own tension or the side has a scale | SPEC §6; issue #138 | `knot-corner.test.ts` | |
| K04 | `expand` | A corner knot gives one point per side, the miter `at + (w/2)/cos(τ/2)·unit(din + τ/2 ± 90)` | SPEC §6; issue #138 | `knot-corner.test.ts` | |
| K05 | `expand` | `in`/`out` never change contours, point counts or segment types; masters stay compatible | AGENTS rule 5; issue #138 | `knot-corner.test.ts` | |
| K06 | `expand` | \|τ\| > 120 is an error naming the source and knot | comparison proof (7 at 110-119 clean, 2 at 155 broken); issue #138 | `knot-corner.test.ts` | the exact limit of 120 is unsourced, the arbiter's choice; owner to confirm |
| K07 | `expand` | r = (w/2)·tan(\|τ\|/2) ≥ either arm's centreline length is a fold error | SPEC §6; issue #138 | `knot-corner.test.ts` | |
| K08 | `place` | `in`/`out` on the first or last knot of an open stroke is an error | SPEC §5; issue #138 | `knot-corner.test.ts` | |
| K09 | `schema`, `bind`, `place` | Empty or malformed `in`/`out` is a load error; a bare negative `scale` literal a bind error; a negative value a place error | SPEC §5; issue #138 | `knot-corner.test.ts` | |
| K10 | `place` | turn and scale carried by rotate/scale/attach/trim; single-axis flip negates turn and never swaps in/out (only rings are closed; their knots carry neither) | SPEC §5; issue #138 | `knot-corner.test.ts` | |
| K11 | `place` | A named knot's port keeps the knot's `dir` | SPEC §5; issue #138 | `knot-corner.test.ts` | |
| K12 | `place` | Output has `in`/`out` only when given, only the fields given; turn rounded to 9 decimals, not reduced | SPEC §5; issue #138 | `knot-corner.test.ts` | |
| K13 | `inspect` | handleIn lies along din and handleOut along dout, each with its side's tension | issue #138 | `knot-corner.test.ts` | |

## Knot editing (`knotedit.ts`, `GlyphEditor.tsx`; issue #141)

| Id | Where | Law | Source | Proof | Notes |
|---|---|---|---|---|---|
| KE01 | `inspect` | `InspectedKnot` carries `in`/`out` as placed, only when given, only the fields given | issue #141; K12 | `knot-unlock.test.ts` | |
| KE02 | `dragHandle` | Locked drag: new `dir` = handle angle − the dragged side's turn; a smooth knot behaves exactly as before in direction. The length part (tension) is replaced by KE14 | issue #141 | `knot-unlock.test.ts` | direction only since #140 |
| KE03 | `dragCornerHandle` | Unlocked drag: turn = handle angle − dir in (−180, 180]; 3 decimals. The length part (scale) and its refusals are replaced by KE15 and KE17 | issue #141 | `knot-unlock.test.ts` | turn only since #140 |
| KE04 | `snapCornerDrag` | turn snaps to the angle step and stays in (−180, 180]; scale snaps to 0.05, never below one step | issue #141 | `knot-unlock.test.ts` | |
| KE05 | `planKnotHandleEdit` | in/out fields written as plain decimals: replaced, added inside the map, or the map added after the last pair; a formula field locks the whole call; every other byte kept | issue #141; SPEC rule 6 | `knot-unlock.test.ts` | |
| KE06 | `planKnotHandleEdit` | `smooth` deletes the `in` and `out` pairs whole; with other fields it is an error | issue #141 | `knot-unlock.test.ts` | |
| KE07 | `planKnotHandleEdit` | A same-value edit writes nothing | issue #141 | `knot-unlock.test.ts` | |
| KE08 | editor | "Unlock tangents" is off on open, kept across selection, never stored, disabled on end knots of an open stroke | issue #141; K08 | `GlyphEditor.unlock.test.tsx` | |
| KE09 | editor | Locked drags write dir/tension only; unlocked drags write only that side's turn/scale; any drag adding an error is refused | issue #141 | `GlyphEditor.unlock.test.tsx` | |
| KE10 | editor | "Make smooth" is enabled only on a corner knot and is one undo step | issue #141 | `GlyphEditor.unlock.test.tsx` | |
| KE11 | editor | The panel shows each side's turn and scale (defaults 0 and 1); a corner knot's circle has `data-corner="true"` | issue #141 | `GlyphEditor.unlock.test.tsx` | |
| KE12 | editor | Undo, redo, Save and the dirty guard cover every new edit | issue #141 | `GlyphEditor.unlock.test.tsx` | |
| KE13 | editor | The `<svg>` has `touch-action: none`; knot and handle `pointerdown` call `preventDefault()`; capture stays on the `<svg>` | issue #141 (Pointer Events: touch-action; selection start is the pointerdown default) | `GlyphEditor.unlock.test.tsx` | |
| KE14 | `dragHandle` | Locked drag finds the tension from the real segment: the handle ends at the drop, L = \|to − K.at\|; tangents meet: tension = L ÷ (c × t); fallback: tension = L × S ÷ (c × d/3); L ≥ d gives the smallest tension reaching d (d ÷ (c × t), or 3 × S ÷ c) and `capped: true`; 3 decimals; independent of the knot's current tension and of history (no drift) | SPEC §6 handle rule, per-knot tension, corner knots, inverted by hand; issue #140 | `knot-drag-tension.test.ts`, `GlyphEditor.tension.test.tsx` | |
| KE15 | `dragCornerHandle` | Unlocked drag finds the scale from the real segment: scale = L ÷ (T × t); fallback L × S ÷ (T × d/3); L ≥ d gives the smallest scale reaching d (d ÷ (T × t), or 3 × S ÷ T) and `capped: true`; turn as KE03; the side's existing scale does not enter | SPEC §6; issue #140 | `knot-drag-tension.test.ts`, `GlyphEditor.tension.test.tsx` | |
| KE16 | `dragHandle`, `dragCornerHandle` | Both take `(stroke, index, side, to)` (no start point); `out` is the segment to the next knot, `in` from the previous, wrapping on a closed stroke; the other tangent is the neighbour's dout (dir + out.turn) or din (dir + in.turn); results carry `capped` | issue #140 | `knot-drag-tension.test.ts` | |
| KE17 | `dragHandle`, `dragCornerHandle` | Refusals are errors, never throws, each saying what was expected: to equals K.at; no such side or knot; d is 0; fallback with S ≤ 0; locked with c = 0; unlocked with T = 0. "Started on its knot", locked "tension is 0" and unlocked "scale is 0" are gone | issue #140 | `knot-drag-tension.test.ts`, `knot-unlock.test.ts`, `knot-handle-edit.test.ts` | exact message wording is not pinned |
| KE18 | `snapHandleDrag`, `snapCornerDrag` | `capped` is passed through; an uncapped tension or scale snaps to the nearest step; a capped one snaps UP to the smallest step multiple at or above it (never below one step; an exact multiple stays); refused drags pass through | issue #140 | `knot-drag-tension.test.ts`, `knot-snap.test.ts`, `knot-unlock.test.ts` | arbiter's choice; owner may overrule |
| KE19 | editor | Every drag (locked, unlocked, preview and release) uses the new functions with the active stroke and knot index; while a drag is capped `data-testid="edit-capped"` reads "Handle at its longest: the segment length", absent otherwise and after release; past the cap and back writes the KE14 (KE15) value for the point, whatever came before | issue #140 | `GlyphEditor.tension.test.tsx`, `GlyphEditor.test.tsx`, `GlyphEditor.snap.test.tsx`, `GlyphEditor.live.test.tsx`, `GlyphEditor.unlock.test.tsx` | wording is the arbiter's choice |

## Drawing view: side panel, zoom and pan (`zoom.ts`, `GlyphView.tsx`, `GlyphEditor.tsx`; issue #143)

| Id | Where | Law | Source | Proof | Notes |
|---|---|---|---|---|---|
| Z01 | glyph page, editor | The drawing area and a side panel (`side-panel`, about 22rem) sit side by side; the panel holds Layers, Parts, Details, Diagnostics (glyph page) or the angle step, Unlock tangents, Make smooth, `edit-panel`, Layers, Parts (editor); the top row, master switch and zoom controls stay outside it. `side-panel-toggle` (aria-expanded, "Hide panel" / "Show panel") collapses it to the button; the state is stored per workspace under `typemason.sidepanel:<workspace>` as `"collapsed"` (or absent) and shared by both screens | issue #143; owner choice 2026-12-28 | `GlyphView.zoom.test.tsx`, `GlyphEditor.zoom.test.tsx` | the 24rem minimum height and the panel's own scrolling need a real browser (e2e, screenshots) |
| Z02 | `zoom.ts`, both screens | The view is the svg viewBox with the drawing area's aspect. Fit = the glyph box grown on one axis to that aspect, centred. z = Fit width ÷ view width, kept in [0.5, 64]. The view starts at Fit; master, layers, parts, active knot and edits (preview, release, undo, redo) keep it; a resize keeps centre and z and takes the new aspect | issue #143; SPEC §8 | `zoom.test.ts`, `GlyphView.zoom.test.tsx`, `GlyphEditor.zoom.test.tsx` | the 0.5 and 64 limits are the arbiter's |
| Z03 | `zoom.ts`, both screens | Ctrl/Cmd + wheel zooms about the pointer by exp(−deltaY × 0.002) (deltaMode 1: × 16; 2: × area height), default prevented; a plain wheel is not handled; at a limit it stops, still about the pointer. Buttons Zoom out / Fit / Zoom in (÷1.25, Fit, ×1.25 about the centre), read-out `zoom-level` as a percentage of Fit; keys 0, + / =, − unless focus is in a text field or Ctrl/Cmd is held | issue #143; common drawing-tool practice | `zoom.test.ts`, `GlyphView.zoom.test.tsx`, `GlyphEditor.zoom.test.tsx` | the 0.002 rate is the arbiter's |
| Z04 | `zoom.ts`, both screens | Space + left drag and middle drag move the view so the glyph follows the pointer exactly (px × units per px, both axes); cursor `grab` / `grabbing`; a pan never starts a knot or handle drag, never selects or deselects, is not an edit; Space in a text field or on a button is left alone | issue #143 | `zoom.test.ts`, `GlyphView.zoom.test.tsx`, `GlyphEditor.zoom.test.tsx` | |
| Z05 | both screens | Knots, handles, ports and labels are drawn at their Fit size ÷ z (glyph units), label offsets too; lines stay non-scaling | issue #143; SPEC §8 | `GlyphView.zoom.test.tsx`, `GlyphEditor.zoom.test.tsx` | |
| Z06 | both screens | At any zoom and pan, a knot drag (glyph page) and a handle drag (editor) convert the pointer through the current view: the drop is the glyph point under the pointer | issue #143 | `GlyphView.zoom.test.tsx`, `GlyphEditor.zoom.test.tsx` | |

## Glyph view colours (`glyphview.ts`; issue #155)

| Id | Where | Law | Source | Proof | Notes |
|---|---|---|---|---|---|
| GC01 | `glyphColors(P)` | One wheel `wheelHues(11 + P)`. Part k takes slot round(k × N / P) (halves up), N = 11 + P, so the parts spread over the whole wheel; the other colours fill the free slots lowest first, in the order baseline, left, advance, right, xheight, cap, ascender, descender, handles, locked, ports. No two colours share a hue; P = 0 gives no parts | issue #155 (owner: part hues too close) | `glyphview.test.ts` | worked examples P = 1, 2, 3 in the issue |

## Narration only (not laws)

Behaviour a test pins because the code does it today, with no source outside the code. These catch regressions but never set a Coverage entry.

- The exact wording of most error messages. Only messages pinned by `fixtures/invalid.yaml` are contract.
- The default values in `foundry/parts/*.yaml` (for example `serif.reach` of 0.9 × stem, `tail.sweep` of 0.3 × x_height). They are design choices awaiting a proof image in M2.
- The port names of the new Parts (`seat_left`, `top_join` and so on) until a glyph uses them.
- The specimen page: slider step, default size 64 px, the candidate word list for the default text (issue #59; judged by image, tests only wire it).
