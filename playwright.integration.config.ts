// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { defineConfig, devices } from "@playwright/test";
import { e2ePort } from "./tests/e2e-support/ports";

// The integration lane (#30): the launcher image against a seeded FerroEHR CDR in the compose
// stack of docker/compose.integration.yml, which the global setup starts and the global teardown
// removes (scripts/integration/stack.ts). INTEGRATION_STACK=external runs the specs against a
// stack that is already up; INTEGRATION_KEEP_STACK=1 leaves the stack up for its logs.
const PORT = await e2ePort("LAUNCHER_PORT");

export default defineConfig({
  testDir: "tests/integration",
  // The specs share one CDR whose data some of them write, so they run one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env["CI"]),
  retries: 0,
  timeout: 60_000,
  reporter: process.env["CI"] ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://localhost:${PORT}`, locale: "en-US", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  globalSetup: "./tests/integration-support/global-setup.ts",
  globalTeardown: "./tests/integration-support/global-teardown.ts",
});
