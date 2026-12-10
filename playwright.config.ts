// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { defineConfig, devices } from "@playwright/test";

// The journeys run the production build (`pnpm test:e2e` builds first) on a port of their own, so
// a dev server on 3000 never answers them.
const PORT = Number(process.env["LAUNCHER_E2E_PORT"] ?? "3100");
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 2 : 0,
  reporter: process.env["CI"] ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL, locale: "en-US", trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "pnpm start",
    url: baseURL,
    env: { NODE_ENV: "production", PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
