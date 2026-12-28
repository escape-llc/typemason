# Typemason: compiler specification, typemason/v1alpha1

The schema says what a document may contain. This file says what it means.
If the two disagree with the code, the code is wrong.

## 1. Documents

| Kind | Answers | Implemented in code? |
|---|---|---|
| Part | What is this brick? | No, only YAML |
| Filter | What does this effect take? | Yes, one function per Filter |
| Glyph | How is this letter built? | No |
| Flavor | What does it feel like? | No |
| Font | What gets shipped? | No |

- A document is identified by `kind` plus `metadata.name`. Filenames carry no meaning.
- Parse as YAML 1.2. Quote any expression containing a comma when it sits inside `[ ]` or `{ }`.
- The compiler never writes to source documents.
- **The foundry** is the user's workspace folder, one subfolder per kind: `parts/`, `filters/`, `glyphs/`, `flavors/`, `fonts/`. Every operation is given a workspace (section 14) and finds everything through it; the foundry is the folder the workspace's layout names (default `foundry`, under the workspace root); no tool takes a list of files. A document's path is reported relative to the foundry (`parts/stem.yaml`). A missing subfolder counts as empty. The repository's own sample is `foundry/`; `schema/`, `fixtures/` and `src/` belong to the compiler, not the foundry. A foundry may hold several Fonts; they share its glyph documents (a Font lists the glyphs it includes).
- A Font `spec` may carry optional plain-text metadata: `copyright`, `trademark`, `description`, `designer`, `designerUrl`, `manufacturer`, `license`, `licenseUrl` and a four-character `vendorId`. They are shipped in the UFO `fontinfo.plist` (section 9 has the key for each). An empty string is an error; leave a field out instead.
- Reserved for later: `Kerning`, `Features`, `Proof`.

## 2. Pipeline

    load → bind → merge → evaluate → place → [skeleton filters] → expand
         → [merge overlaps] → [outline filters] → space → export

Types for each hand-off are in `src/core/contracts.ts`. Stages are pure. The unit of
work is one glyph in one master, and that pair is also the cache key.

**Bind** is the static pass after load. `bind(project, font)` checks one Font and every
document it reaches, for everything that does not depend on a number's value: the schema, duplicate
`kind` plus `name`, every reference (Part, Filter, Flavor, Glyph, `useGlyph`, part swaps, ports, `attach`),
shadowing, cycles, `prev` with nothing below, selectors, rule params the glyph does not declare, filter
params, axes, instances and `defaultMaster`, and the units of tokens, params, sides and filter arguments.
Units are typed for each glyph and master separately, one layer at a time from the lowest, with `prev` carrying
the type below; a problem is reported once, at the lowest layer where it appears. Units of `use[].with`, `at`,
`anchors`, `advance`, Part geometry and port fields are typed too, in two scopes. Part scope: the Part's params
(each with its declared type; an angle is a ratio), then the merged tokens of each master; every Part is typed
whether or not a glyph uses it. Glyph scope: the glyph's params (any unit), then tokens, plus `id.port.x|y|dir|width`
of earlier instances. A port reference must name an earlier instance, a port the Part has (for a swapped part, the
port of the part finally drawn) and a field it gives: `.dir` and `.width` only on ports that declare them
(automatic ports of lines and curves have both). `join: smooth` needs exactly one attach and `dir` on both ports.
Typing never folds constants; only a bare literal is checked for its value (a negative `tension`, a ring whose
literal `side * 2 >= width` or `cap * 2 >= height`). Every other value check, and evaluation itself, belongs to
`place`, because it needs port values from earlier instances. A problem in another Font does not block this one. `bindAll` binds every Font and also
checks the documents no Font reaches, for references and names.

If there are no errors, bind returns a `Bound`: a deep-frozen copy of what the Font reaches, kept apart from the
source project. `merge`, `resolve` and `explain` take a `Bound` and throw `NotBoundError` for anything else, so
nothing runs on a project that has not been checked. Warnings alone still give a `Bound`. What is left for
`resolve` depends on values: division by zero, `sqrt` of a negative number, `atan2(0, 0)`, a result that is not finite.

## 3. Merge

The stack is the Font's `layers` followed by the master's `layers`.
Values apply in three passes, each in stack order:

1. font-wide values
2. rules selecting by label
3. rules selecting by `matchNames`

Within a flavor, rules apply in list order. A rule that uses `matchNames` with
label conditions belongs to pass 3.

So **specific beats general, then later beats earlier**. A correction such as
"capitals are 8% heavier" survives when Bold replaces `stem`.

- `prev` is the value built so far, in parentheses. It is an error where there is none.
- Merging works on expressions. Nothing is evaluated until merging is finished, so
  `hairline: 0.8 * stem` follows whatever `stem` ends up as.
- A Glyph's own `params` are the lowest layer for params.
- `useGlyph` takes `use`, `params`, `spacing` and `anchors` from the other glyph. The
  original keeps its name, labels and unicodes, and rules match against those.
- `parts` replaces a Part wherever that role is used. The replacement must accept every
  param and expose every port the glyph uses.
- Filters merge by `name` and keep the position where they were added.

## 4. Evaluate

Scope, first match wins: params, then tokens. A param may not share a token's name.

- In a Glyph, `id.port.x`, `.y`, `.dir` and `.width` refer to instances defined **earlier** in `use`.
- `with` values are evaluated in the glyph's scope. Param defaults are evaluated in the part's scope.
- Dependencies resolve in topological order. A cycle is an error that prints its path.

Types: `upm` is a length, and a bare number is a ratio. An angle is written as a ratio.

| Operation | Result |
|---|---|
| length ± length, ratio ± ratio | same type |
| length ± ratio | error, unless the ratio is a literal `0` |
| length × ratio, length ÷ ratio | length |
| length ÷ length | ratio |
| length × length, ratio ÷ length | error |
| `min` `max` `clamp` | arguments must share a type |
| `lerp(a, b, t)` | `a` and `b` share a type, `t` is a ratio |
| `sin(a)`, `cos(a)` | `a` is a ratio, an angle in degrees (as in `dir`); result is a ratio |
| `atan2(y, x)` | both lengths or both ratios; result is a ratio, an angle in degrees in (-180, 180]. `atan2(0, 0)` is an error |
| `hypot(a, b)` | same type; result has that type and is never negative |
| `sqrt(r)` | `r` is a ratio and not negative; result is a ratio |

Trig results are rounded to 9 decimal places, so `sin(180)` is exactly 0 and every JavaScript engine gives the same bytes.

A literal `0` counts as either type. `at`, `width`, `sides` and `advance` must be lengths.

## 5. Place

Font units, y up, origin on the baseline. Order for one instance: evaluate, `flip`
about the part's origin, rotate, translate.

- **No `at` or `attach`:** the part's origin lands on the glyph's origin.
- **One `attach`:** translate so the two ports meet. With `join: smooth`, first rotate so both directions agree.
- **Two `attach`es:** lines and curves only. Both ends land on their targets. Interior knots
  and directions follow the similarity transform that carries the old ends to the new. Widths do not change.
- Every line has ports `start` and `end`. Every curve has those plus its named knots. Declared ports win on a clash.
- A port's `dir` is the heading of the stroke at that port, the same as a knot's `dir`.
- Lines become two-knot strokes, and rings become closed four-knot strokes (top, left, bottom, right,
  travelling counterclockwise). After this stage only strokes and shapes exist.
- `flip` is about the part's origin: `horizontal` x to -x and `dir` to 180 - dir, `vertical` y to -y and `dir` to -dir,
  `both` both (`dir` + 180). A single-axis flip reverses a closed stroke's knots (the first stays first) and adds 180 to
  every `dir`, and reverses a shape's points (the first stays first), so closed strokes and shapes always run
  counterclockwise. Open strokes keep their knot order. Declared ports of rings and shapes follow only the `dir`
  formula. Every `dir` in the output (knots and ports) is rounded to 9 decimals and reduced to [0, 360).
- **Knot `tension` (optional).** A knot of a curve stroke or of a `knots` param may carry `tension`, a ratio expression like the stroke's.
  It sets the handle length at that knot, both the handle arriving and the one leaving, and it is the only per-knot control of handle
  size; the direction of the handles at a knot is its `dir`. A knot without it uses the stroke's `tension`. It is typed like the stroke's
  (a bare negative literal is a bind error naming the knot; a negative value is a place error). It never changes the number of points or
  the segment types, so compatibility between masters is unaffected, and it is carried unchanged through flip, rotate, scale, attach and
  trim (a flip that reverses a closed stroke keeps each knot's own tension). In the output a knot has `tension` only when it was given.
- **Corner knots: `in` and `out` (optional).** A knot of a curve stroke or of a `knots` param may carry `in` and/or `out`, each a map
  with `turn` and/or `scale` (ratio expressions; an empty map is a load error). `in` is the side arriving from the previous knot, `out`
  the side leaving to the next. That side's direction is `dir + turn` (turn 0 when omitted) and its tension is the knot's tension (its
  own, else the stroke's) times `scale` (1 when omitted). Both are relative, so changing `dir` turns the whole corner and changing
  `tension` resizes both handles without changing the corner's shape. A bare negative `scale` literal is a bind error naming the knot; a
  negative value is a place error. `in` or `out` on the first or last knot of an open stroke is an error naming the knot (a corner needs a
  segment on both sides). `turn` and `scale` are carried unchanged through rotate, scale, attach and trim. A single-axis flip negates
  every `turn` and never swaps `in` and `out` (only rings are closed, and their knots carry neither); `flip: both` changes neither. A named
  knot's port keeps the knot's `dir`. In the output a knot has `in`/`out` only when given, with only the fields given, evaluated (a
  `turn` is rounded to 9 decimals and not reduced).
- Two `attach`es are the similarity that carries own port 1 to target 1 and own port 2 to target 2. It is an error if
  the two own ports, or the two targets, are less than 1e-9 apart. Every `dir` is rotated by the transform's angle, not recomputed.
- `place` evaluates in `use` order, so `at`, `with` and later instances see the port values (`x y dir width`, glyph
  coordinates) of earlier ones. It uses exact `Math` trig and rounds nothing but directions. A problem is reported at the
  glyph's `use` entry (`Glyph/<name>`, path `spec.use[i]`), naming the instance and the Part; all problems are reported.
- Every stroke records its `geometry`, `line` or `curve` (rings are `curve`), taken from the Part's kind. It alone
  decides the segment type in `expand`. A stroke and a shape carry the `source` of the `use` entry that made them (`place` always sets it; hand-built Skeletons may omit it).

## 6. Expand

Each knot gives one point per side, at half its width along the normal: right of travel is `dir - 90`,
left is `dir + 90`. Nothing is ever subdivided to fit better; if a curve fits badly, the source needs another knot.

An open stroke with n knots is one contour starting at the right point of knot 0: the right side (n-1 segments),
the end cap, the left side back down (n-1 segments), the start cap. That is 2n segments. A ring is two contours:
the outer one through the right points (counterclockwise), then the counter through the left points, starting at
the top and running through the knots in reverse order (clockwise). Contour ids are the instance id, and
`<id>.counter`. A shape is one contour; its points must run counterclockwise with positive area, else it is an error.

Segment type is structural, never decided by values: strokes with `geometry: line` give line segments on the sides,
`curve` strokes and rings give curve segments, and shapes and caps are lines. It is the same in every master.

Handles, for a segment from P to Q at distance d, with unit tangents tP and tQ along the direction of travel:
- If the lines through P along tP and through Q along tQ meet at M with `P + t*tP = M = Q - s*tQ`, t > 0 and s > 0,
  each handle is `tension` × the distance to M (|PM| and |QM|), at most d.
- Otherwise (parallel, or M behind either point) each handle is d / 3. If d is 0 both handles sit on the point.
- **Per-knot tension.** The handle that leaves P uses P's own `tension` in place of the stroke's, and the handle that arrives at Q uses Q's.
  Where the fallback applies, a knot that has its own `tension` scales that handle to `d / 3 * (knot tension / stroke tension)`, at most d
  (so setting a knot's tension to the stroke's changes nothing); with a stroke tension of 0 the fallback is not scaled. Sides, caps and
  rings follow the same rule, each handle taking the tension of the knot it belongs to.
- **Corner knots.** At a knot with `in`/`out`, din = `dir + in.turn` and dout = `dir + out.turn`; the corner angle τ is dout - din
  reduced to (-180, 180]. Every segment between knot i and knot i+1 (centreline and both sides, whichever way a side is traversed) uses
  knot i's out direction and out tension and knot i+1's in direction and in tension; the left side, running backwards, uses those
  directions + 180. A side's tension is (knot tension, else stroke tension) × `scale`; in the fallback its handle is
  d / 3 × (side tension / stroke tension), at most d, whenever the knot has its own `tension` or that side has a `scale`.
  The knot still gives exactly one point per side: the miter, where the offset rails of the two sides meet,
  `at + (w/2) / cos(τ/2) · unit(din + τ/2 ± 90)` (left +, right -). With τ = 0 it is the ordinary side point.
  |τ| > 120 is an error. With h = w/2 and r = h · tan(|τ|/2) (how far the inner point sits back along each arm), it is an error
  if r is at least the distance from the knot to the previous knot or to the next one: the inner side would fold over itself.
  Both errors name the stroke's source and the knot. A sharper corner is made from two strokes and a `trim`.

Ends follow the stroke's `cut`. `square` joins the two side points of the end knot. `flat` makes the cap horizontal:
each side point slides along the line through it parallel to the knot's `dir` until it reaches the knot's y. A flat cut at an end
where `abs(sin dir)` < 1e-3 is an error. Outer contours run counterclockwise and counters clockwise,
including after a flip. Errors name the item's `source` (doc, path, span, text); with none they use
`Skeleton/<glyph>` and the item id.

**Trim.** A Glyph `use` entry may carry `trim`, a list of `{ end: start|end, to: <instance>.<left|right> }`. It re-cuts one end of a
straight stroke along a side of another straight stroke, so a diagonal can meet a bar (a T-join) or two bars can meet in a clean
corner (two trims, one each way). Left and right are of the target's direction of travel (right is `dir - 90`). Each of the end's two
side points keeps its own rail (the line through it along the stroke's travel `u`) and slides along it to where it meets the
target's side rail (the line through the target's knot 0 offset by half its width to that side, along its travel `v`): with `P` the
side point and `B` the rail's point, the new point is `P + t*u` with `t = cross(B - P, v) / cross(u, v)`. The cap stays a straight
line between the two new points, replaces the end's `cut`, and point count, segment types and order never change. Rails come from the
placed knots, never from moved points, so the order of instances and of trims does not matter. Nothing is rounded here. Errors, each
naming glyph, instance, end and master, all reported: an unknown target; the stroke itself as target; either stroke not a straight
line (curves are stage 2); a parallel rail (`abs(cross(u, v))` < 1e-9); a hit outside the target's own rail segment (tolerance 1e-6),
so an L corner needs bars that overhang it; a new point at or beyond the stroke's other end; the same end trimmed twice. A side other
than `left` or `right` is a schema error. `apiVersion` stays `v1alpha1` (an optional key).

**Trim, stage 1b.** A trim entry may carry `reach: segment|line` (default `segment`, the behaviour above). With `reach: line` the
target's rail is an infinite line, so the "hit outside the target's own rail segment" error is dropped for that entry; every other
error stays (parallel, a new point at or beyond the stroke's other end, curves, the same end twice). Any other value is a schema
error. `to` may also be an object `{ x: <length> }` or `{ y: <length> }`: the vertical or horizontal line at that glyph coordinate
(for example `to: { y: cap_height }`), evaluated per master like any length. Each side point slides along its own rail to that line,
`t = (c - P.y) / u.y` for a `y` line (`x` likewise), and the cap, structure and order rules are those above. A stroke parallel to the
line (`abs(u.y)` < 1e-9 for a `y` line) is an error, as is the inversion; `reach` together with a flat target is an error (the line is
already infinite), `x` and `y` both in one object is a schema error, and so is an `x` or `y` key beside a string `to`. Errors name
glyph, instance, end and master, all reported. `apiVersion` stays `v1alpha1`.

**Trim, stage 1c.** A trim entry may carry `sides: both | left | right` (default `both`, the behaviour above). `left` and `right` are
of the stroke's own travel direction (right = dir - 90). Only the named side point of the end moves; the other stays where the end put it
(or where another entry moves it). The cap stays a straight segment, so point count, segment types and order never change. One end may
now carry two entries if their `sides` do not overlap (one `left`, one `right`); any overlap (two `both`, `both` with a side, or the same
side twice) is the "trimmed twice" error. Every other rule is unchanged per entry: reach, flat targets, parallel, curves, unknown or self
target, and the inversion check (made on the moved points). Errors name glyph, instance, end, side and master, all reported in one run.
A `sides` value other than `both`, `left` or `right` is a schema error. `apiVersion` stays `v1alpha1`.

**Trim, stage 2.** The stroke being trimmed may now be an open `curve` stroke (two or more knots), not only a two-knot `line`; the target is
unchanged (a straight stroke's rail, or a flat `x`/`y` line), and `reach`, `sides` and every other rule work as before. Each moved side point
slides along the straight line through it in the direction of the END KNOT's travel (its tangent) `u` to the target line, with the same
formulas (`t = cross(B - P, v) / cross(u, v)`, or `t = (c - P.y) / u.y` for a flat line). The end segment of that side is then rebuilt by the
handle rule above from the moved point, using the same end tangent; every other point and handle is untouched, so point count, segment types and
order never change, and a straight stroke gives exactly the stage 1 result. For a real curve this is a tangent-ray approximation: the point moves
along the tangent, not along the curved offset. Errors, each naming glyph, instance, end, side and master, all reported: a closed stroke, a
ring or a shape (not trimmable); a target that is not a straight line (stage 3); a parallel tangent (`abs(cross(u, v))` < 1e-9, or `abs(u.y)` <
1e-9 for a flat `y` line); a hit outside the target's rail segment (unless `reach: line`); the same end or side trimmed twice; and the
generalised inversion: a moved point may not move toward the stroke's interior by the distance between the end knot and its neighbouring knot
or more (for a two-knot line this is the old "at or beyond the other end" rule); moving outward is allowed. `apiVersion` stays `v1alpha1`.

**Proof.** `renderProof` (`src/core/proof.ts`, pure) draws one master as an SVG row of its glyphs, left to right with a 0.1 em gap
between bounding boxes. Glyphs with no contours are skipped. Behind the outlines it draws, in a fixed order, overshoot bands
(baseline and x-height), the guide lines baseline, x-height, cap height, ascender and descender (labelled at the left edge),
and each glyph's origin tick and advance line. Guide values come from that master's merged tokens, never constants.
Until M3 spaces glyphs, the advance is the outline's rightmost x. Fill is `nonzero`, so counters (wound opposite to outers)
are holes and overlapping strokes merge. Numbers are rounded to 3 decimals; output is byte-identical for the same input.
`tools/proof.ts [foundry-dir] [outdir] [--font <name>]` (`npm run proof`) renders every Font in the foundry (or the
one named). The standard output is the stacked page: `build/index.html` links every font, and `build/<font-name>/index.html`
(the Font's `metadata.name`) stacks every master's proof one under another, in master order, each under a heading with the
master's name and axis location. The per-master SVGs, `build/<font-name>/proof/<master>.svg`, are its supporting files. The last
line printed is the path of `build/index.html`. Pages are deterministic (no timestamps). An explicit outdir is for one Font (the
named one, else the first), gets `<master>.svg` directly inside it and no pages.

## 7. Filters

Run in list order within each stage. A skeleton filter sees centerlines, so stem weight
survives slanting and stretching. Every filter must give all masters the same contours,
points and segment types in the same order.

A filter with `needsMerge` merges overlaps in every master first. If the merged outlines stop
matching between masters, the build stops and names the glyph. It never falls back silently.

Ink traps are not a filter. They belong to the join, so a Part provides them.

Randomness depends only on `seed`, glyph name and point index, never on the master.

## 8. Space

- Left sidebearing is from x = 0 to the outline's leftmost extent, not to its control points. Right is the mirror of that.
- `advance` replaces both, and leaves the outline where it is.
- Coordinates and advance are rounded once, here, half up.
- The outline shifts by dx = left sidebearing - minX (true extreme of the curves); advance = left + width + right, rounded from the unrounded sum. An `advance` glyph has no `spacing`.
- A negative sidebearing is an error on the glyph (one per side). An empty outline with no `advance` is an error. Anchors are expressions over tokens, params and ports (issue #52).
- An anchor may use `id.port.x`, `.y`, `.dir` and `.width` of an instance defined earlier in `use`, exactly as `at` does. `place` carries the ports of every placed instance (glyph coordinates, after flip, `at` and `attach`; `dir` in [0, 360)) in the Skeleton, and `space` evaluates anchors with them. The value is in the placed frame; spacing then shifts it like any other anchor, and it is rounded once at the end. A glyph without port anchors exports the same bytes as before.
- Where problems are reported (once, at the lowest layer): `bind` reports an unknown instance, an unknown port, and `.dir` or `.width` on a port that lacks it. Building reports an anchor that names an instance that failed to place: one error per anchor and master, naming the glyph, anchor and master, in addition to the place error. Neither stage stops at the first problem.

### 8.1 Inspect (editor data)

Two read-only functions give an editor the numbers the build already computes. They change no output.

- `inspectGlyph(bound, glyph, master)` returns `{ instances, trims, attaches, diagnostics, bbox, advance, lsb, rsb, anchors }`. It works on a glyph with errors: it returns the instances that could be placed and expanded, with the diagnostics, and then `advance`, `lsb`, `rsb` are 0 and `anchors` is empty.
  - `instances[]` in `use` order: `id`, `part` (the part finally drawn, after swaps), `kind`, `closed`, `tension` (strokes only: the stroke's own tension, the default for knots without one), `params` (the instance's `with` values as numbers in font units), `knots` (`name?`, `at`, `dir`, `width`, `tension?` when given, and for curve strokes `handleIn` / `handleOut`, the handle points of the centre line by the section 6 rule), `ports` (every port in glyph coordinates, `dir` in [0, 360)), `outline` (its own contours), `bbox` (true extremes), `pointCount` (a line segment is 1 point, a curve 3) and `segmentTypes` (one list per contour).
  - `trims[]`: one per applied side: `instance`, `end`, `side`, `target` (instance id, or `flat x` / `flat y`), `railFrom`, `railTo` (two points on the target rail; for a flat target, the moved point and the point one unit along the line), `from` (side point before) and `to` (after).
  - `attaches[]`: one per attach entry: `instance`, `ownPort`, `targetInstance`, `targetPort`, `join`, and `transform { dx, dy, angle, scale? }`. The transform maps the part's own origin to (dx, dy) and turns it by `angle` degrees; `scale` appears only when two ports are attached (a similarity).
  - Coordinates, boxes and `anchors` are as placed, before spacing and rounding, so they overlay each other. `advance`, `lsb` and `rsb` come from the spaced (rounded) outline: `lsb` is its left extreme, `rsb` is `advance` minus its right extreme.
- `listCodepoints(bound, fontName)` returns one entry per codepoint the Font's glyphs list, in ascending order: `{ codepoint, char, class, glyph, status }`. `class` comes from the Unicode general category (`letter-upper`, `letter-lower`, `digit`, `punctuation`, `symbol`, `mark`, else `other`). `status` is `built`, `error` (the glyph has an error in some master) or `missing`; a `missing` entry (`glyph: ""`) is added for each printable ASCII codepoint U+0020 to U+007E that no glyph claims.
- `inspectFont(bound, fontName)` returns `{ glyphs, summary, diagnostics }`. `glyphs` has one entry per glyph the Font lists, in the Font's order: `{ glyph, unicodes, masters, status }`, where `unicodes` are as written in the Glyph and `masters` has one `{ master, status, diagnostics }` per master in the Font's order. A master's `diagnostics` are exactly what `place`, `expand` and `space` report for that glyph and master (no duplicates, same order); its `status` is `error` if any of them is an error, else `built`. A glyph's `status` is `error` if any master is. A bad glyph never stops the others. `summary` is `{ glyphs, built, error, errors, warnings }`: `built` and `error` count glyphs; `errors` and `warnings` count diagnostics over every glyph and master entry (an error in four masters counts four). The top-level `diagnostics` are font-level ones, not tied to a glyph, and are not in the summary totals; today the only one is an unknown Font name. It never changes what `buildFont` produces.

## 9. Export

- UFO per master plus a designspace file. fontmake builds static fonts and the variable font.
- Overlaps stay in variable fonts and are merged in static ones.
- Vertical metrics come from the `ascender`, `descender` and `line_gap` tokens.
- `kind: Font` supplies names, version, vendor, axes and instances.
- `buildFont(bound)` runs place, expand and space for every glyph of the Font in every master; `exportFont(bound, built)` turns the result into text files, paths relative to `<build>/<font>/`. Any error: no `built`, and `files` is empty.
- File set, per master `ufo/<master>.ufo/`: `metainfo.plist` (creator, formatVersion 3), `fontinfo.plist`, `layercontents.plist`, `lib.plist` (`public.glyphOrder` = the Font's glyph order), `glyphs/contents.plist`, one `glyphs/<file>.glif` per glyph. Nothing else. Plus `<font>.designspace`. Files are sorted by path.
- Text: plists indent with a tab, glifs and the designspace with two spaces; `\n` line ends, one trailing newline, no BOM; plist keys sorted.
- Glifs (format 2): `advance`, `unicode` (uppercase hex, at least four digits), `anchor` (sorted by name), `outline`, in that order. A glyph with no contours writes no `outline`. One run of points per segment in model order: line is `line`; curve is `offcurve`, `offcurve`, `curve`; the last point is the contour start and is not written twice. Off-curve points carry `type="offcurve"`; no `smooth`. File names follow the UFO 3 rules; two names giving the same file (ignoring case) are an error on `Font/<name>`, `spec.glyphs[n]` of the later glyph.
- `fontinfo.plist` holds exactly: `familyName`, `styleName` (the master name), `unitsPerEm`, `ascender`, `descender`, `xHeight`, `capHeight`, `openTypeHheaLineGap` (from the master's tokens, half up, integers), `openTypeOS2VendorID` (when the Font has `vendorId`), `versionMajor`, `versionMinor` (`"1.234"` is 1 and 234; the minor has three digits, else an error at `spec.version`), plus the optional metadata keys below when the Font has the matching field.
- Font metadata (issue #41): these optional Font `spec` fields are plain text and are copied unchanged into every master's `fontinfo.plist` (XML-escaped, keys sorted like all others). A field that is absent writes nothing, so a Font without them exports exactly as before.

  | Font field | fontinfo key |
  |---|---|
  | `copyright` | `copyright` |
  | `trademark` | `trademark` |
  | `description` | `openTypeNameDescription` |
  | `designer` | `openTypeNameDesigner` |
  | `designerUrl` | `openTypeNameDesignerURL` |
  | `manufacturer` | `openTypeNameManufacturer` |
  | `license` | `openTypeNameLicense` |
  | `licenseUrl` | `openTypeNameLicenseURL` |
  | `vendorId` | `openTypeOS2VendorID` |

  A field written as an empty string is an error naming the Font file, document and field (write nothing to leave it out). `vendorId` must be exactly four printable ASCII characters (space to `~`). Any other Font field is still an error.
- Designspace: format 4.1, sections `axes`, `sources`, `instances`. `<dimension name>` is the axis name. The default master is not marked; it is the source whose location equals the axis defaults. Instances carry `name` and a style name. fontTools reads the lowercase attributes `familyname` and `stylename` (without them the variable build fails for instances), so sources and instances write only those lowercase spellings (arbiter ruling on #55).
- Compile (`npm run compile -- [root] [--font name]`, issue #59): export, then run `uvx --python 3.12 fontc <build>/<font>/<font>.designspace --output-file <build>/<font>/<font>.ttf` (hard-coded until settings, #58; fontc output passes through), then regenerate the proof pages. A failing Font is named, the others still run, the exit code is non-zero. Static fonts keep overlaps.
- Specimen: when `<font>.ttf` exists, `<build>/<font>/index.html` gets a Specimen section above the masters (pure builder `renderSpecimen` in `src/core/specimen.ts`; the tool only says whether the file exists): `@font-face` with a relative url and `font-weight`/`font-stretch` ranges from the `wght`/`wdth` axes, an editable text area (default text: every character the Font has, then words spelled only from them), a slider per axis (Font min, max, default) setting `font-variation-settings`, and a size slider. No network, no libraries. `<build>/index.html` marks such Fonts with "specimen". Without a TTF the pages are unchanged.

## 10. Errors and warnings

Every message names the file, the document and the value, and says what was expected. The
agent reads these, so they are part of the interface. Report all problems, not just the first.

Every diagnostic carries a span: file, line and column, with the end exclusive. Lines and columns start at 1,
columns count UTF-16 units after any byte order mark, and a CRLF is one line break. A quoted value includes its
quotes. The span covers the whole value, except a syntax error in a plain one-line scalar, which covers the
offending character. A YAML syntax error uses the range the YAML parser gives. Each diagnostic also names the
document (`Kind/name`), the path inside it (`spec.use[1].attach.base`) and the exact source text of the value
(never a re-printed number). `format` writes one line:
`file:line:col: error|warning: Kind/name path (value): reason. Expected: ...`, with line breaks in the value shown as `\n`.

Diagnostics are sorted by file (forward slashes, compared by UTF-16 code unit), then numeric line, numeric column,
then message. The same problem seen in several glyphs or masters is reported once. Same input, byte-identical output.

A smooth join needs `dir` on both ports. Two-ended `attach` does not constrain the end tangents.

Warnings: an expression that does not move linearly with weight, a counter or gap thinner than
0.25 × stem, a named-glyph rule on more than a quarter of the font, and an unused Part or Flavor.

## 11. Done means

1. Every case in `fixtures/` passes.
2. `n o s` match between all masters in point count and segment type, and so do the rest.
3. The same input gives byte-identical output.
4. The font installs and sets `Hanoves noon` at 16 px in a browser.
5. `explain n width --master bold` prints each layer that touched the value.
6. `terminal`, part swapping, `useGlyph` and two-ended `attach` each have a test, since the sample letters use none of them.

## 12. Build order

Each milestone ends with `npm test` passing.

| # | Milestone | Done when |
|---|---|---|
| M0 | Project setup: Peggy, strict TypeScript, test runner | The skipped grammar test runs and passes |
| M1 | Load, parse, type-check expressions, merge, evaluate, `explain` | `fixtures/resolve.yaml` passes; `x_height + 10` is rejected |
| M2 | Place and expand | `proof` writes an SVG of every master; `n o s` match across masters |
| M3 | Space and export UFO + designspace | fontmake builds a static and a variable font from them |
| M4 | **fontc test** | fontc builds the same sources; results compared and written up. **Decides the app shell (section 14).** |
| M5 | Command line, packaged with Bun | `typemason check/build/explain/proof` work from one executable |
| M6 | Tauri app: open a folder, live preview, build | Edits to YAML appear in the preview within a second |
| M7 | Filters, starting with `slant` | Slanted masters still blend |

Stop after M4 and report before starting M5.

## 13. Out of scope for the first version

Kerning, OpenType features, accents, true italics, hinting and an editor.
Serif, finial, ear, spur, tail and tittle Parts exist as descriptors, but drawing them is unproven until the proof image (M2d) renders them.
Curved shape edges are out too: shapes are straight-edged, so bracketed serifs and round tittles are chamfered polygons.
Slanting moves a curve's extreme points, so slanted output is a draft until that is handled.

## 14. Architecture

| Piece | Choice | Where |
|---|---|---|
| Font logic | TypeScript and Peggy | `src/core/` |
| Command line | The same core, packaged with Bun | `src/cli/` |
| Desktop app | Tauri, with a thin Rust layer | `src-tauri/`, with the React front end in `src/app/` |
| Font binaries | fontc, bundled as a separate executable | called from Rust or the CLI |
| Tests only | Python, fontTools and fontmake | `tests/` |

    Webview    editor, preview, core
       ↕ Tauri commands
    Rust       files, folder watching, runs fontc
       ↕ process
    fontc      UFO + designspace → .ttf / variable .ttf

Rules:
- **The workspace manager.** The caller of the engine builds a `Workspace` over a root folder it controls and passes it in; the engine has no hard-coded paths. `Workspace` has a `layout` (`foundryDir`, `buildDir`, `proofDir(font)`; defaults `foundry`, `build`, `build/<font>/proof`, spelled only in `src/core/workspace.ts`), `readDocuments()` (every `.yaml`/`.yml` file of the foundry's five folders, sorted by folder in the order parts, filters, glyphs, flavors, fonts then by name in code-unit order, paths relative to the foundry; a missing folder is empty) and `write(path, data)` (path relative to the root, folders created; an empty path, an absolute path, a drive, or any `..` segment is an error naming the path). `MemoryWorkspace` (pure) records writes in `written`; `NodeWorkspace` (`tools/node-workspace.ts`) is the only code that touches disk for the foundry and build output. The schema ships with the engine and is not read through the workspace. The CLIs take the workspace root (default: the current folder); a root with no foundry is an error naming the expected folder.
- **Settings.** The workspace has one settings file, `typemason.settings.json` at the root (`layout.settingsFile`, spelled only in `src/core/workspace.ts`), read with `Workspace.readSettings()`. It is JSON validated by a zod schema in `src/core/settings.ts`: `{ version: 1, defaultBackend, backends: { <name>: { kind: fontc | fontmake | none, command: [words], args?: [words], output: variable | static | both } } }`. Objects are strict (an unknown key is an error). A file is complete or an error: `version`, `defaultBackend` and `backends` are required and nothing is merged over defaults. `backends` must not be empty, `defaultBackend` must name one of them, `command` must have at least one word and no word may be empty (an absolute executable path is allowed). An absent file gives `defaultSettings` (fontc and fontmake through `uvx --python 3.12`) with no diagnostics; a leading BOM is ignored. Problems are Diagnostics with doc `Settings`, a dotted path with bracketed indexes (`backends.fontc.command[1]`), the offending value as JSON, and all are reported together; on error `settings` is `defaultSettings`, and tools exit non-zero without running a back-end. Settings never hold secrets and are never written into sources. `tools/settings-backend.ts` builds the argv for a back-end.
- **Settings: stages (issue #105, slice 1).** After the font build, optional stages can run in this order: `hint`, `subset`, `compress` (audit and proof come later). The optional key `stages` (strict, settings stay `version: 1`) holds at most one object per stage: `{ enabled, kind, command: [words], args?: [words] }` plus `unicodes` for `subset` and `quality` for `compress`. Kinds: `hint` is `ttfautohint` or `tilvisan`; `subset` is `fonttools` or `skera`; `compress` is `fonttools` or `ttf2woff2`. No stage runs unless a file enables it, and `Settings.stages` is `{}` when the key is absent. Every key except `args` and `quality` is required, and a disabled stage is validated like an enabled one. `unicodes` is comma-separated lowercase hex codepoints or `lo-hi` ranges (no `U+`, spaces or empty items), each at most `10ffff`, `lo <= hi`, passed to the tool unchanged. `quality` is an integer 0 to 11 and only allowed with `ttf2woff2`. Unknown keys are errors, and problems are Diagnostics as above. `enabledStages(settings)` lists enabled stages in pipeline order; `stageCommand(stage, config, input, output)` in `tools/settings-backend.ts` builds the argv (`command`, `args`, then: hint `IN OUT`; subset fonttools `IN --unicodes=U --output-file=OUT`, skera `-p IN -u U -o OUT`; compress fonttools `-o OUT IN`, ttf2woff2 `IN -o OUT` and `-q N` when set). `defaultStageCommands` holds the default command words per stage and kind. Fixture: `fixtures/stage-settings.json`.
- `src/core/` uses no Node, Bun, Tauri or DOM APIs. It takes strings and returns data, so it runs in all three places.
- Rust holds no font logic. If it passes a few hundred lines, stop and say so.
- The user's fonts are plain YAML in a folder they own. The app never hides them in a database.
- **If M4 shows fontc cannot build our output correctly:** keep fontmake. Run it as a bundled Python process (Electron `utilityProcess` supervising Python, talking JSON lines over stdin/stdout, logs on stderr) and reconsider Electron instead of Tauri.

### 14.1 Jobs

A job is one request that the app, the CLI or any other caller sends to the engine and watches until it ends. The contract is pure (`src/core/jobs.ts`) and plain JSON, so the transport (Tauri commands, JSON lines, a CLI) is chosen later (M5/M6).

- `JobRequest { id, kind, args }`; `JobEvent { id, seq, phase, message, progress? }`; `JobResult { id, ok, cancelled?, outputs, diagnostics }`. A result is told apart from an event by having `ok` (it has no `seq`).
- `createJobRunner(handlers)` gives `run(req)`, an async stream of events then exactly one result, which is always last, and `cancel(id)`.
- Events of one job have `seq` 0, 1, 2, ... with no gaps. `progress` is in [0, 1] and never goes down within a job. `outputs` are workspace-relative paths, sorted.
- `ok` is false when the handler throws (the message is in the result), when any diagnostic is an error, when the kind is unknown (a message event names the kind and the known kinds), and when the job was cancelled (`cancelled: true`). Warnings alone keep `ok` true. Nothing rejects: a handler that throws never escapes the runner.
- `cancel(id)` aborts the handler's `AbortSignal` and returns true; for an id that is unknown or already finished it returns false. A second job with the id of a live job is rejected with an `ok: false` result and the first is unharmed. An id may be reused once its job has finished. Jobs with different ids run independently.
- Node handlers (`tools/jobs.ts`, `nodeJobHandlers(root)`): `check` (validate the workspace); `export` (check, then UFO and designspace into the build folder); `compile` (check, export, build with the settings back-end, then proofs; phases `check`, `export`, `build`, `proof` in that order). `export` and `compile` take optional `font`; `compile` also `backend`. A broken foundry stops after the check phase. Problems become diagnostics, never exceptions. Cancel is looked at between phases, and a back-end or proof process that is running is killed (with its child processes), so a cancelled job ends promptly with `cancelled: true`. The output of those processes is captured, not inherited: each non-empty line becomes a job event with `phase` `log` (the proof step's lines keep the phase `proof`) and no `progress`. When no caller asks for the lines (the plain CLIs), they are still printed on the console.
- Wire format (`src/core/jobwire.ts`, `tools/job-cli.ts`, issue #93): one JSON object per line. `JobCommand` is `{ "type": "run", "request": JobRequest }` or `{ "type": "cancel", "id" }`; `encodeCommand`/`parseCommand` and `encodeItem`/`parseItem` convert lines and values, and a parse gives `ok: false` with an error naming the field that is wrong, never an exception. `tsx tools/job-cli.ts <workspaceRoot>` (`npm run job`) reads commands on stdin and writes only events and results on stdout (tool console output goes to stderr). A line that is not a valid command gives one failed result with id `""`. Jobs with different ids run at the same time; the process exits 0 when stdin has closed and every job has ended, and 2 when the workspace root is missing. The app starts this process as a child for now; how it is packaged is issue #114.

## 15. Rendering in the app

| View | Technology |
|---|---|
| Glyph editor | SVG: knots, handles and ports are real elements |
| Glyph grid and long proofs | Canvas, through `new Path2D(d)` |
| Proof files from the CLI | SVG |
| Real-size check | The built font, loaded with `FontFace` and set as text |

- The core exports one SVG path string per glyph; both views use it.
- One path per glyph, `nonzero` fill. Never one path per part: seams show.
- Flip y once, at the outermost transform.
- Scale canvases by `devicePixelRatio`. Handles keep a constant screen size when zooming.
- Start with SVG everywhere. Move a view to canvas only when it is measurably slow.

## 16. Decisions so far

| Decision | Reason |
|---|---|
| YAML for sources, JSON Schema (written in YAML) to validate | Comments, clean diffs, expressions without quotes |
| Kubernetes-style `apiVersion` / `kind` / `metadata` / `spec`, labels and selectors | Every file says what it is; flavors target glyphs by label |
| All lengths relative; only `upm` is absolute | Any glyph works in any font |
| Glyph files hold structure, flavors hold numbers | One set of glyphs, many fonts |
| Specific beats general, then later beats earlier | Corrections survive weight changes |
| Masters are stacks of Tuning flavors | One mechanism, and masters stay compatible |
| Bold-condensed is its own Tuning flavor | Weight and width fight each other at that corner |
| Skeleton filters run before stroke expansion | Slanting and squeezing keep stem weight |
| Ink traps belong to Parts, not filters | They need to know where strokes join |
| Peggy for expressions | Successor to PEG.js |
| Tauri + fontc, Bun for the CLI | No Python in the shipped app; pending M4 |
| Name: Typemason | Quick search found no clash; TypeMaison exists, so check trademarks before launch |
