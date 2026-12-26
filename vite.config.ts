/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The app reads the pure core (`@core`), the schema and the sample foundry from this same repo root.
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@core": fileURLToPath(new URL("./src/core", import.meta.url)) } },
  // Dev only (issue 114): where the job process runs from, until the back-end is packaged.
  define: { __REPO_ROOT__: JSON.stringify(fileURLToPath(new URL(".", import.meta.url)).replace(/[\\/]+$/, "").replaceAll("\\", "/")) },
  clearScreen: false,
  server: { port: 1420, strictPort: true, fs: { allow: ["."] } },
  // Whole-app tests reload the foundry through the compiler; the shared CI runner is about three times slower than a laptop, so 5 s (the default) is too tight.
  test: { environment: "jsdom", include: ["src/app/**/*.test.{ts,tsx}"], testTimeout: 20_000 },
});
