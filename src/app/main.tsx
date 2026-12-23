"use client";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

const root = createRoot(document.getElementById("root")!);
// Inside the desktop shell the app opens a real workspace; in a plain browser it shows the bundled foundry.
if ("__TAURI_INTERNALS__" in window) {
  void Promise.all([import("./workspace/tauri-launch.ts"), import("./jobs/tauri-jobs.ts"), import("./jobs/client.ts")]).then(([l, j, c]) => {
    const launcher = l.tauriLauncher();
    root.render(<App launcher={launcher} jobs={c.createJobClient(j.tauriJobPort(() => launcher.workspacePath()))} readOutput={(p) => j.readWorkspaceText(launcher.workspacePath(), p)} />);
  });
} else {
  root.render(<App />);
}