// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { defineConfig, devices } from "@playwright/test";
import { e2ePort } from "./tests/e2e-support/ports";
import { e2eRunDirs } from "./tests/e2e-support/run-dirs";

// The journeys run a production build of their own on a free port of their own, or on
// LAUNCHER_E2E_PORT, so neither a dev server nor a run from another worktree answers.
const PORT = await e2ePort("LAUNCHER_E2E_PORT");
// TODO(#26): the stub CDR takes its port from e2ePort("LAUNCHER_E2E_STUB_CDR_PORT"), never PORT + 1.
const baseURL = `http://localhost:${PORT}`;
// Each run keeps its keys and its build in directories of its own port, so a second run in the
// same checkout replaces neither under the first run's server. The specs read the key files from
// the environment, which every worker inherits from the runner, as it does the port.
const DIRS = e2eRunDirs(PORT);
process.env["LAUNCHER_SIGNING_KEY_FILE"] = DIRS.signingKeyFile;
process.env["LAUNCHER_SEAL_KEY_FILE"] = DIRS.sealKeyFile;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 2 : 0,
  reporter: process.env["CI"] ? [["github"], ["html", { open: "never" }]] : "list",
  use: { baseURL, locale: "en-US", trace: "on-first-retry" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  globalTeardown: "./tests/e2e-support/teardown.ts",
  // The server refuses to start without its keys, so the journeys generate throwaway ones.
  webServer: {
    command:
      `node scripts/dev/generate-sandbox-keys.mjs ${DIRS.keysDir} --replace && pnpm build && ` +
      `node ${DIRS.buildDir}/output/server/index.mjs`,
    url: baseURL,
    env: {
      NODE_ENV: "production",
      LAUNCHER_BUILD_DIR: DIRS.buildDir,
      PORT: String(PORT),
      LAUNCHER_ORIGIN: baseURL,
      LAUNCHER_SIGNING_KEY_FILE: DIRS.signingKeyFile,
      LAUNCHER_SEAL_KEY_FILE: DIRS.sealKeyFile,
    },
    reuseExistingServer: false,
    timeout: 300_000,
  },
});
