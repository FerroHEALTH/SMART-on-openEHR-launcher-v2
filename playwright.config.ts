// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { defineConfig, devices } from "@playwright/test";
import { e2ePort } from "./tests/e2e-support/ports";

// The journeys run the production build (`pnpm test:e2e` builds first) on a free port of their
// own, or on LAUNCHER_E2E_PORT, so neither a dev server nor a run from another worktree answers.
const PORT = await e2ePort("LAUNCHER_E2E_PORT");
// TODO(#26): the stub CDR takes its port from e2ePort("LAUNCHER_E2E_STUB_CDR_PORT"), never PORT + 1.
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
