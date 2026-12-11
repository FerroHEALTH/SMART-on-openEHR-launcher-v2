// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { definePlugin } from "nitro";
import { getCdrConfig } from "../cdr/runtime";
import { getFixture } from "../fixture/runtime";

/**
 * Loads the CDR configuration and the launch fixture when the server starts, and stops the
 * process with the reason when either is refused, so neither waits for the first picker to
 * surface.
 */
export function checkPickersAtStartup(
  exit: (code: number) => never = process.exit,
  load: () => Promise<unknown> = () => Promise.all([getCdrConfig(), getFixture()]),
): Promise<void> {
  return load().then(
    () => undefined,
    (error: unknown) => {
      // NOTE: no specification governs this: our own design; the message names the variable and
      // the problem, never the CDR password.
      console.error(`the launcher cannot start: ${error instanceof Error ? error.message : error}`);
      exit(1);
    },
  );
}

/** The Nitro runtime plugin that runs {@link checkPickersAtStartup} as the server starts. */
export default definePlugin(() => {
  void checkPickersAtStartup();
});
