# Typemason app

Tauri v2 desktop shell with a Vite, React 19 and TypeScript front end. It is a scaffold: the page loads the repo's sample
`foundry/` through the pure core (`@core` is an alias for `../src/core`) and shows document counts and diagnostics.

## Run

Needs Node 24, and for the desktop window the Rust toolchain (rustup), MSVC build tools and the WebView2 runtime.

    cd app
    npm install
    npm run dev                          # front end only, http://localhost:1420
    npm run test                         # Vitest smoke test
    npm run typecheck
    npm run build                        # type check, then Vite build into dist/
    npm run tauri dev                    # desktop window with hot reload
    npm run tauri build -- --debug --no-bundle   # builds src-tauri/target/debug/typemason.exe

## What is where

| Path | Contents |
|---|---|
| `src/` | The React app: `foundry.ts` (load and bind through the core), `App.tsx`, the smoke test |
| `src-tauri/` | Rust shell: `Cargo.toml`, `tauri.conf.json`, `capabilities/` (core defaults only), `icons/` |
| `toolcrib/` | Vendored toolcrib UI toolkit (source copied in by `npx toolcrib init`), imported as `#toolcrib` |
| `scripts/make-icon.mjs` | Writes the placeholder icon; `npx tauri icon src-tauri/app-icon.png` regenerates `src-tauri/icons/` |

The core stays untouched and pure. Rust only opens the window; it has no font logic.
