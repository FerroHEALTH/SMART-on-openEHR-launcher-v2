// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { definePlugin } from "nitro";
import { getBuildInfo } from "../build-info/runtime";

/**
 * Reads `LAUNCHER_VERSION` and `LAUNCHER_REVISION` when the server starts, and stops the process
 * with the reason when one is refused, so the footer never shows a value it could not parse.
 */
export function checkBuildInfoAtStartup(exit: (code: number) => never = process.exit): void {
  try {
    getBuildInfo();
  } catch (error) {
    // NOTE: no specification governs this: our own design; the message names the variable.
    console.error(`the launcher cannot start: ${error instanceof Error ? error.message : error}`);
    exit(1);
  }
}

/** The Nitro runtime plugin that runs {@link checkBuildInfoAtStartup} as the server starts. */
export default definePlugin(() => {
  checkBuildInfoAtStartup();
});
