/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The app reads the pure core (`@core`), the schema and the sample foundry from this same repo root.
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@core": fileURLToPath(new URL("./src/core", import.meta.url)) } },
  clearScreen: false,
  server: { port: 1420, strictPort: true, fs: { allow: ["."] } },
  test: { environment: "jsdom", include: ["src/app/**/*.test.{ts,tsx}"] },
});
