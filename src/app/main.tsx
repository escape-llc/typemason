"use client";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

const root = createRoot(document.getElementById("root")!);
// Inside the desktop shell the app opens a real workspace; in a plain browser it shows the bundled foundry.
if ("__TAURI_INTERNALS__" in window) {
  void import("./workspace/tauri-launch.ts").then((m) => root.render(<App launcher={m.tauriLauncher()} />));
} else {
  root.render(<App />);
}