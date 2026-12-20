# Working on Typemason

Typemason builds fonts from YAML. Glyphs are assembled from parametric parts ("bricks"),
and stacked flavors supply every number. **Read `SPEC.md` before changing anything.**
It is the authority: if code and spec disagree, the code is wrong, unless you stop and say why the spec should change.

The owner is not a Rust or font-engineering expert. Explain choices in plain words and
let tests and proof images do the convincing.

## Commands

    npm install
    npm test          # expression evaluator, grammar, checker, fixtures
    npm run check     # validate all YAML documents

Run both before saying any work is done. Never weaken or delete a test to make it pass.

## Layout

| Path | Contents |
|---|---|
| `schema/` | JSON Schema for all document kinds, written in YAML |
| `parts/ filters/ glyphs/ flavors/ fonts/` | Sample sources for the first ten glyphs |
| `fixtures/` | Expected values and must-fail cases. The compiler's acceptance tests |
| `src/core/expr.*` | Peggy grammar and evaluator  |
| `src/core/contracts.ts` | Types passed between pipeline stages |
| `tools/check.ts` | Validator: schema plus cross-document checks |
| `docs/` | Proof images from the throwaway prototype |

## Rules

1. **Follow the milestones** in SPEC.md section 12 in order. Stop after M4 and report.
2. **Keep `src/core/` pure.** No Node, Bun, Tauri or DOM APIs. Strings in, data out.
3. **Keep Rust thin.** Files, watching, running fontc. No font logic. Flag it if it grows past a few hundred lines.
4. **Never hand-write font tables.** UFO + designspace out; fontc or fontmake build the binary.
5. **Compatibility is sacred.** Every master must give the same contours, points and segment types in the same order. Never subdivide adaptively. Test this for every glyph.
6. **Nothing absolute in sources** except `upm`. No raw coordinates in glyph files.
7. **Errors are an interface.** Name the file, document and value, and say what was expected. Report all problems, not just the first.
8. **Output must be deterministic.** Same input, byte-identical output.
9. **Schema changes** need a SPEC.md update, a fixture, and a note in PROGRESS.md. Don't bump `apiVersion` without asking.
10. **Look at your work.** After geometry changes, render the proof and view the image before reporting.

## Progress

Keep `PROGRESS.md` current: milestone, what works, what doesn't, open questions.
Start each session by reading it.
