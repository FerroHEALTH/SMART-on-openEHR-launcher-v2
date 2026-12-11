// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { resolve } from "node:path";

/** The git-ignored files of one integration run, under `root`. */
export interface IntegrationPaths {
  readonly dir: string;
  readonly secretsDir: string;
  readonly dbPasswordFile: string;
  /** The password of the launcher's CDR user, which no proxy answer may carry. */
  readonly launcherPasswordFile: string;
  readonly keysDir: string;
  readonly signingKeyFile: string;
  readonly sealKeyFile: string;
}

/** Names the credential and key files `scripts/integration/stack.ts` writes for a run. */
export function integrationPaths(root: string): IntegrationPaths {
  const dir = resolve(root, ".integration");
  const secretsDir = resolve(dir, "secrets");
  const keysDir = resolve(dir, "keys");
  return {
    dir,
    secretsDir,
    dbPasswordFile: resolve(secretsDir, "db-password"),
    launcherPasswordFile: resolve(secretsDir, "cdr-launcher-password"),
    keysDir,
    signingKeyFile: resolve(keysDir, "signing-key.pem"),
    sealKeyFile: resolve(keysDir, "seal-key"),
  };
}
