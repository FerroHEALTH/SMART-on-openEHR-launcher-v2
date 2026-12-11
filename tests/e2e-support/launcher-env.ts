// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { STUB_CDR_USERNAME } from "../fixtures/stub-cdr";
import type { E2eRunDirs } from "./run-dirs";

/** What tells one e2e launcher from another: its port, its origin, its fixture and its stub CDR. */
export interface E2eLauncher {
  readonly dirs: E2eRunDirs;
  readonly port: number;
  readonly origin: string;
  readonly fixtureFile: string;
  /** The port of the stub CDR the launcher reads. */
  readonly cdrPort: number;
}

/** Returns the environment an e2e launcher runs the run's production build with. */
export function e2eLauncherEnv(launcher: E2eLauncher): Record<string, string> {
  return {
    NODE_ENV: "production",
    LAUNCHER_BUILD_DIR: launcher.dirs.buildDir,
    PORT: String(launcher.port),
    LAUNCHER_ORIGIN: launcher.origin,
    LAUNCHER_SIGNING_KEY_FILE: launcher.dirs.signingKeyFile,
    LAUNCHER_SEAL_KEY_FILE: launcher.dirs.sealKeyFile,
    LAUNCHER_FIXTURE_FILE: launcher.fixtureFile,
    CDR_BASE_URL: `http://127.0.0.1:${launcher.cdrPort}/rest/openehr/v1`,
    CDR_AUTH: "basic",
    CDR_USERNAME: STUB_CDR_USERNAME,
    CDR_PASSWORD_FILE: launcher.dirs.cdrPasswordFile,
    CDR_REQUEST_TIMEOUT_MS: "5000",
  };
}
