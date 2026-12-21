# Typemason

Build fonts from YAML bricks. A glyph file says how a letter is built; stacked flavors
say how it looks. An agent edits the YAML; the compiler draws, checks and exports.

    npm install && npm test && npm run check

- `SPEC.md`: what everything means, the architecture and the build plan
- `AGENTS.md`: rules for coding agents

![Four masters and blended in-betweens from the prototype](docs/prototype-blending.png)

## The app

A Tauri v2 desktop shell around a Vite, React 19 and TypeScript front end (`src/app/`). It loads the sample `foundry/`
through the pure core (`@core` is an alias for `src/core`) and shows document counts and diagnostics.
Needs Node 22 or later; the desktop window also needs the Rust toolchain (rustup), MSVC build tools and the WebView2 runtime.

    npm install
    npm run dev          # front end only, http://localhost:1420
    npm test             # node:test (core, tools), then Vitest (app)
    npm run typecheck    # core and tools with no DOM, then the app with DOM
    npm run build        # type check, then Vite build into dist/
    npm run tauri dev    # desktop window with hot reload
    npm run tauri build -- --debug --no-bundle   # builds src-tauri/target/debug/typemason.exe

UI work: read the toolcrib block in `AGENTS.md`; import UI from `#toolcrib`.