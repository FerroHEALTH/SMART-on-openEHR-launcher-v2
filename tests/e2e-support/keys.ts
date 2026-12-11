// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import type { SealingKeys } from "../../src/server/keys/key-ring";
import { importSealingKey } from "../../src/server/keys/sealing-key";

/**
 * Imports the sealing key of the server under test from the file `playwright.config.ts` names.
 *
 * @throws Error when `LAUNCHER_SEAL_KEY_FILE` is unset, so a spec run outside the config fails
 *   loud instead of reading another run's key.
 */
export async function e2eSealingKeys(): Promise<SealingKeys> {
  const file = process.env["LAUNCHER_SEAL_KEY_FILE"];
  if (file === undefined || file === "") {
    throw new Error(
      "LAUNCHER_SEAL_KEY_FILE is unset; run the journeys through playwright.config.ts",
    );
  }
  return { current: await importSealingKey(await readFile(file, "utf8"), "e2e") };
}
