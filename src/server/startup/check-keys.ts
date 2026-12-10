// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { definePlugin } from "nitro";
import { getKeyRing } from "../keys/runtime";

/**
 * Loads the keys when the server starts, and stops the process with the reason when the key
 * configuration is refused, so a bad key file never waits for the first request to surface.
 */
export function checkKeysAtStartup(exit: (code: number) => never = process.exit): Promise<void> {
  return getKeyRing().then(
    () => undefined,
    (error: unknown) => {
      // NOTE: no specification governs this: our own design; the message names the variable and
      // the problem, never key material.
      console.error(`the launcher cannot start: ${error instanceof Error ? error.message : error}`);
      exit(1);
    },
  );
}

/** The Nitro runtime plugin that runs {@link checkKeysAtStartup} as the server starts. */
export default definePlugin(() => {
  void checkKeysAtStartup();
});
