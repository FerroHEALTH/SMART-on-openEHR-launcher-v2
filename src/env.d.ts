// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/// <reference types="vite/client" />

/** The build-time values `vite.config.ts` defines (https://vite.dev/config/shared-options#define). */
interface ImportMetaEnv {
  /** The `version` of `package.json` when the bundle was built. */
  readonly LAUNCHER_BUILD_VERSION?: string;
  /** The output of `git rev-parse HEAD` when the bundle was built, or empty outside a checkout. */
  readonly LAUNCHER_BUILD_REVISION?: string;
}
