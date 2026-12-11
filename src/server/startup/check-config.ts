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

/** Collects the configuration problems; {@link collectConfigProblems} unless a test injects one. */
export type CollectProblems = (inputs: ConfigInputs) => Promise<readonly string[]>;

/** Names an unexpected error by its `name` alone: its message or stack may hold a value. */
function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.name)
    ? error.name
    : "an unknown error";
}

/**
 * Checks the whole configuration when the server starts, and stops the process with every
 * problem at once when any is refused, so a bad configuration never waits for a request.
 *
 * A check that fails for any other reason stops the process too, printing only the error's
 * name, so the server never starts on a configuration it could not check.
 */
export async function checkConfigAtStartup(
  exit: (code: number) => never = process.exit,
  inputs: ConfigInputs = runtimeConfigInputs(),
  collect: CollectProblems = collectConfigProblems,
): Promise<void> {
  let problems: readonly string[];
  try {
    problems = await collect(inputs);
  } catch (error) {
    // NOTE: no specification governs this: our own design. Nitro only logs a rejected plugin
    // promise, so a check that throws would leave the server running: fail closed instead,
    // and print no message or stack, which may quote a secret's value.
    console.error(
      `the launcher cannot start: the configuration check failed with ${errorName(error)}`,
    );
    exit(1);
  }
  if (problems.length > 0) {
    // NOTE: no specification governs this: our own design; each line names a variable and its
    // fix, never a secret's value.
    console.error(describeConfigProblems(problems));
    exit(1);
  }
}

/**
 * The Nitro runtime plugin that runs {@link checkConfigAtStartup} as the server starts.
 *
 * NOTE: no specification governs this: our own design. Nitro does not await a plugin, so the
 * server listens while the check runs. That window is safe: every handler reads its
 * configuration through the lazy loaders (the key ring, the CDR configuration, the fixture),
 * which refuse the same configuration, so a request in that window fails closed.
 */
export default definePlugin(() => {
  void checkConfigAtStartup();
});
