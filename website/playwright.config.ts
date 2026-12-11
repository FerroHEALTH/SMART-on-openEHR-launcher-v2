// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// The accessibility scan of the built site: `pnpm build`, then `pnpm check:a11y`.
import { defineConfig, devices } from "@playwright/test";

const port = 4321;
const base = "/SMART-on-openEHR-launcher-v2/";

export default defineConfig({
  testDir: "tests",
  forbidOnly: Boolean(process.env["CI"]),
  reporter: process.env["CI"] ? "github" : "list",
  // A trailing slash keeps the base path when a test resolves a relative path against it.
  use: { baseURL: `http://localhost:${port}${base}` },
  projects: [
    { name: "light", use: { ...devices["Desktop Chrome"], colorScheme: "light" } },
    { name: "dark", use: { ...devices["Desktop Chrome"], colorScheme: "dark" } },
  ],
  webServer: {
    // --ignore-lock keeps astro preview in the foreground, where Playwright stops it after the
    // run; without it the server moves itself to the background when it detects a coding agent.
    command: `pnpm exec astro preview --port ${port} --ignore-lock`,
    url: `http://localhost:${port}${base}`,
    reuseExistingServer: !process.env["CI"],
  },
});
