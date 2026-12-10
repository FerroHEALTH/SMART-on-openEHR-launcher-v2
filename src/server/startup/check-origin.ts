// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { definePlugin } from "nitro";
import { getLauncherOrigin } from "../config/runtime";

/**
 * Reads `LAUNCHER_ORIGIN` when the server starts, and stops the process with the reason when it
 * is refused, so a bad origin never waits for the first discovery request to surface.
 */
export function checkOriginAtStartup(exit: (code: number) => never = process.exit): void {
  try {
    getLauncherOrigin();
  } catch (error) {
    // NOTE: no specification governs this: our own design; the message names the variable.
    console.error(`the launcher cannot start: ${error instanceof Error ? error.message : error}`);
    exit(1);
  }
}

/** The Nitro runtime plugin that runs {@link checkOriginAtStartup} as the server starts. */
export default definePlugin(() => {
  checkOriginAtStartup();
});
