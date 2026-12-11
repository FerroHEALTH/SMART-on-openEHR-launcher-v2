// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { BuildInfo } from "../../lib/build-info";

/** The path that names the running build; the deploy lane reads it after a release. */
export const VERSION_PATH = "/version";

/**
 * The body of the version answer.
 *
 * `version` is the release version without its `v` (`0.4.0`), or `development` for any other
 * build; `revision` is the full commit SHA, or `unknown`.
 */
export interface VersionBody {
  readonly version: string;
  readonly revision: string;
}

/** Returns the body of the version answer for a build. */
export function versionBody(info: BuildInfo): VersionBody {
  return {
    version: info.version.kind === "release" ? info.version.version : "development",
    revision: info.revision.kind === "known" ? info.revision.sha : "unknown",
  };
}

/**
 * Builds the version answer: 200 with a JSON object that no cache keeps.
 *
 * It names only what the page footer already shows, so it tells a visitor nothing new.
 */
export function versionResponse(info: BuildInfo): Response {
  // NOTE: no specification governs this: our own design, so a deploy proves which build serves
  // the public origin; a bare 200 from /healthz does not, the build it replaces answers too.
  return new Response(JSON.stringify(versionBody(info)), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
