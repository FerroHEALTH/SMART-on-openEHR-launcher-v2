// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { ConfigError } from "./config-error";
import { describeOriginProblem, type LauncherOrigin, parseLauncherOrigin } from "./origin";

let origin: LauncherOrigin | undefined;

/**
 * Returns the launcher's external origin from `LAUNCHER_ORIGIN`, read on the first call.
 *
 * The startup plugin calls it before the server serves a request, so a bad value stops the
 * server at startup; the origin is never taken from a request header.
 *
 * @throws {@link ConfigError} when `LAUNCHER_ORIGIN` is missing or refused.
 */
export function getLauncherOrigin(): LauncherOrigin {
  if (origin === undefined) {
    const parsed = parseLauncherOrigin(process.env);
    if (!parsed.ok) {
      throw new ConfigError("invalid-origin", describeOriginProblem(parsed.error));
    }
    origin = parsed.value;
  }
  return origin;
}
