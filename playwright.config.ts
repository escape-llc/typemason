import { defineConfig } from "@playwright/test";

// Browser end-to-end tests (issue 97). They drive the web build with a real mouse and keyboard,
// which jsdom cannot do (pointer capture, click retargeting, mouse jitter).
// `channel: "msedge"` uses the Edge already on the machine, so nothing needs downloading;
// set E2E_CHANNEL=chrome (or "" for Playwright's own Chromium after `npx playwright install chromium`) elsewhere.
const channel = process.env.E2E_CHANNEL ?? "msedge";
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: "http://localhost:1431", ...(channel ? { channel } : {}), viewport: { width: 1280, height: 1000 }, trace: "retain-on-failure" },
  webServer: { command: "npx vite --port 1431 --strictPort", url: "http://localhost:1431", reuseExistingServer: !process.env.CI, timeout: 120_000 },
});
