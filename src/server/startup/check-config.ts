// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { definePlugin } from "nitro";
import bundledFixture from "../../../fixtures/ferroehr-sandbox.json";
import {
  type ConfigInputs,
  collectConfigProblems,
  describeConfigProblems,
} from "../config/problems";

/** The inputs of the running server: its environment, its disk and its build's defaults. */
export function runtimeConfigInputs(): ConfigInputs {
  return {
    env: process.env,
    readTextFile: (path) => readFile(path, "utf8"),
    bundledFixture,
    buildDefaults: {
      version: import.meta.env.LAUNCHER_BUILD_VERSION,
      revision: import.meta.env.LAUNCHER_BUILD_REVISION,
    },
  };
}

/**
 * Checks the whole configuration when the server starts, and stops the process with every
 * problem at once when any is refused, so a bad configuration never waits for a request.
 */
export async function checkConfigAtStartup(
  exit: (code: number) => never = process.exit,
  inputs: ConfigInputs = runtimeConfigInputs(),
): Promise<void> {
  const problems = await collectConfigProblems(inputs);
  if (problems.length > 0) {
    // NOTE: no specification governs this: our own design; each line names a variable and its
    // fix, never a secret's value.
    console.error(describeConfigProblems(problems));
    exit(1);
  }
}

/** The Nitro runtime plugin that runs {@link checkConfigAtStartup} as the server starts. */
export default definePlugin(() => {
  void checkConfigAtStartup();
});
