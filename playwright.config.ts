// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { defineConfig, devices } from "@playwright/test";
import { e2ePort } from "./tests/e2e-support/ports";
import { e2eRunDirs } from "./tests/e2e-support/run-dirs";
import {
  basicAuthorization,
  STUB_CDR_PASSWORD,
  STUB_CDR_USERNAME,
} from "./tests/fixtures/stub-cdr";

// The journeys run a production build of their own on a free port of their own, or on
// LAUNCHER_E2E_PORT, so neither a dev server nor a run from another worktree answers.
const PORT = await e2ePort("LAUNCHER_E2E_PORT");
const baseURL = `http://localhost:${PORT}`;
// Each run keeps its keys and its build in directories of its own port, so a second run in the
// same checkout replaces neither under the first run's server. The specs read the key files from
// the environment, which every worker inherits from the runner, as it does the port.
const DIRS = e2eRunDirs(PORT);
process.env["LAUNCHER_SIGNING_KEY_FILE"] = DIRS.signingKeyFile;
process.env["LAUNCHER_SEAL_KEY_FILE"] = DIRS.sealKeyFile;
// The journeys read EHRs from a local stub CDR (tests/stub-cdr/server.ts), never from a real one.
const STUB_CDR_PORT = await e2ePort("LAUNCHER_E2E_STUB_CDR_PORT");
const STUB_CDR_AUTHORIZATION = basicAuthorization(STUB_CDR_USERNAME, STUB_CDR_PASSWORD);
const CDR_PASSWORD_FILE = `${DIRS.keysDir}/cdr-password`;
// A second launcher on the same build reads the bundled fixture, whose 24 EHRs fill more than one
// page of the EHR picker.
const FULL_FIXTURE_PORT = await e2ePort("LAUNCHER_E2E_FULL_FIXTURE_PORT");
const FULL_FIXTURE_URL = `http://localhost:${FULL_FIXTURE_PORT}`;
const launcherEnv = (port: number, origin: string, fixtureFile: string) => ({
  NODE_ENV: "production",
  LAUNCHER_BUILD_DIR: DIRS.buildDir,
  PORT: String(port),
  LAUNCHER_ORIGIN: origin,
  LAUNCHER_SIGNING_KEY_FILE: DIRS.signingKeyFile,
  LAUNCHER_SEAL_KEY_FILE: DIRS.sealKeyFile,
  LAUNCHER_FIXTURE_FILE: fixtureFile,
  CDR_BASE_URL: `http://127.0.0.1:${STUB_CDR_PORT}/rest/openehr/v1`,
  CDR_AUTH: "basic",
  CDR_USERNAME: STUB_CDR_USERNAME,
  CDR_PASSWORD_FILE,
  CDR_REQUEST_TIMEOUT_MS: "5000",
});

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 2 : 0,
  reporter: process.env["CI"] ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL, locale: "en-US", trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  globalTeardown: "./tests/e2e-support/teardown.ts",
  webServer: [
    {
      command: "node tests/stub-cdr/server.ts",
      url: `http://127.0.0.1:${STUB_CDR_PORT}/__health`,
      env: { STUB_CDR_PORT: String(STUB_CDR_PORT), STUB_CDR_AUTHORIZATION },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      // The server refuses to start without its keys and the CDR password file, so the journeys
      // write throwaway ones.
      command:
        `node scripts/dev/generate-sandbox-keys.mjs ${DIRS.keysDir} --replace && ` +
        `printf '%s' '${STUB_CDR_PASSWORD}' > ${CDR_PASSWORD_FILE} && pnpm build && ` +
        `node ${DIRS.buildDir}/output/server/index.mjs`,
      url: baseURL,
      env: launcherEnv(PORT, baseURL, "tests/fixtures/pickers-fixture.json"),
      reuseExistingServer: false,
      timeout: 300_000,
    },
    {
      // Playwright starts the servers in order, so the build above is ready.
      command: `node ${DIRS.buildDir}/output/server/index.mjs`,
      url: FULL_FIXTURE_URL,
      env: launcherEnv(FULL_FIXTURE_PORT, FULL_FIXTURE_URL, "fixtures/ferroehr-sandbox.json"),
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
