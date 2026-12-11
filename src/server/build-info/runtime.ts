// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { type BuildInfo, describeBuildInfoProblem, parseBuildInfo } from "../../lib/build-info";
import { ConfigError } from "../config/config-error";

let buildInfo: BuildInfo | undefined;

/**
 * Returns the running build's version and commit, read on the first call.
 *
 * `LAUNCHER_VERSION` and `LAUNCHER_REVISION`, which the image sets from its `VERSION` and
 * `REVISION` build arguments, win; a local build falls back to the `package.json` version and
 * the `git rev-parse HEAD` that `vite.config.ts` recorded at build time.
 *
 * @throws {@link ConfigError} when a value is set and does not parse.
 */
export function getBuildInfo(): BuildInfo {
  if (buildInfo === undefined) {
    const parsed = parseBuildInfo({
      version: process.env["LAUNCHER_VERSION"] || import.meta.env.LAUNCHER_BUILD_VERSION,
      revision: process.env["LAUNCHER_REVISION"] || import.meta.env.LAUNCHER_BUILD_REVISION,
    });
    if (!parsed.ok) {
      throw new ConfigError("invalid-build-info", describeBuildInfoProblem(parsed.error));
    }
    buildInfo = parsed.value;
  }
  return buildInfo;
}
