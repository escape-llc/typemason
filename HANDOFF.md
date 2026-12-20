# Handing Typemason to Claude Code

## 1. Set up

    unzip typemason.zip && cd typemason
    git init && git add -A && git commit -m "Typemason design and samples"

Install Node 22+. For M3 and M4 you will also need Python 3.11+ (`pip install fontmake`)
and Rust (`rustup`, then `cargo install fontc`). Claude Code can do these with your permission.

## 2. First prompt

> Read AGENTS.md, SPEC.md and PROGRESS.md. Then do M0: install dependencies, move
> `src/expr.*` into `src/core/`, get the Peggy grammar test running, make `npm run typecheck`
> clean, and fix anything that fails. Then do M1. Update PROGRESS.md and stop when M1's
> "done when" is met. Ask me before changing the schema.

## 3. After that

One milestone per prompt works well:

> Do M2 from SPEC.md. Show me the proof SVG when you're done.

After M4, read its write-up before continuing: it decides Tauri versus Electron.

## 4. What to check yourself

- The proof images: do the letters look like one family?
- `PROGRESS.md`: is anything marked not working?
- That `npm test` passes on your machine, not just in Claude's report.
