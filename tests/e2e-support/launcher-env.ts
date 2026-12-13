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
  /**
   * The https stub CDR a developer names (#42): its port, the directory of its certificate and of
   * the remote CDR key, and its host. Unset leaves `REMOTE_CDR_MODE` off.
   */
  readonly remoteCdr?: { readonly port: number; readonly dir: string; readonly host: string };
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
    // As the hosted instance behind its proxy, so each test names a client address of its own
    // (tests/e2e-support/client-address.ts) and keeps its count of the per-address limits apart.
    REMOTE_CDR_TRUST_PROXY: "true",
    ...(launcher.remoteCdr === undefined
      ? {}
      : {
          REMOTE_CDR_MODE: "session",
          REMOTE_CDR_SEAL_KEY_FILE: `${launcher.remoteCdr.dir}/seal-key`,
          REMOTE_CDR_ALLOWED_PORTS: `443,${launcher.remoteCdr.port}`,
          REMOTE_CDR_DENY_CIDRS: "192.0.2.0/24",
          REMOTE_CDR_TEST_CA_FILE: `${launcher.remoteCdr.dir}/cert.pem`,
          REMOTE_CDR_TEST_HOST: launcher.remoteCdr.host,
        }),
  };
}
