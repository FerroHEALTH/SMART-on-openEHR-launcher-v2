// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { defineConfig, devices } from "@playwright/test";

// The journeys run the production build (`pnpm test:e2e` builds first) on a port of their own, so
// a dev server on 3000 never answers them.
const PORT = Number(process.env["LAUNCHER_E2E_PORT"] ?? "3100");
const baseURL = `http://localhost:${PORT}`;
const E2E_KEYS = ".e2e-keys";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 2 : 0,
  reporter: process.env["CI"] ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL, locale: "en-US", trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // The server refuses to start without its keys, so the journeys generate throwaway ones.
  webServer: {
    command: `node scripts/dev/generate-sandbox-keys.mjs ${E2E_KEYS} --replace && pnpm start`,
    url: baseURL,
    env: {
      NODE_ENV: "production",
      PORT: String(PORT),
      LAUNCHER_ORIGIN: baseURL,
      LAUNCHER_SIGNING_KEY_FILE: `${E2E_KEYS}/signing-key.pem`,
      LAUNCHER_SEAL_KEY_FILE: `${E2E_KEYS}/seal-key`,
    },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
