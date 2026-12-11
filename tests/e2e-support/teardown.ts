// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { rm } from "node:fs/promises";
import { e2eRunDirs } from "./run-dirs";

/** Removes the keys and the build of the run that ends, which `playwright.config.ts` placed. */
export default async function teardown(): Promise<void> {
  const value = process.env["LAUNCHER_E2E_PORT"];
  if (value === undefined || !/^\d+$/.test(value)) {
    throw new Error("LAUNCHER_E2E_PORT is unset; the teardown cannot name the run's directories");
  }
  const dirs = e2eRunDirs(Number(value));
  await rm(dirs.keysDir, { recursive: true, force: true });
  await rm(dirs.buildDir, { recursive: true, force: true });
}
