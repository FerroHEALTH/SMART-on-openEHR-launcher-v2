// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** The directories and key files of one e2e run, all git-ignored. */
export interface E2eRunDirs {
  readonly keysDir: string;
  readonly signingKeyFile: string;
  readonly sealKeyFile: string;
  /** The stub CDR's password, which the launcher reads as `CDR_PASSWORD_FILE`. */
  readonly cdrPasswordFile: string;
  readonly buildDir: string;
}

/**
 * Names the key and build directories of the run on `port`.
 *
 * Two runs in one checkout hold different ports, so neither replaces the keys or the build under
 * the other's server.
 */
export function e2eRunDirs(port: number): E2eRunDirs {
  const keysDir = `.e2e-keys/${port}`;
  return {
    keysDir,
    signingKeyFile: `${keysDir}/signing-key.pem`,
    sealKeyFile: `${keysDir}/seal-key`,
    cdrPasswordFile: `${keysDir}/cdr-password`,
    buildDir: `.e2e-build/${port}`,
  };
}
