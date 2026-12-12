// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { definePlugin } from "nitro";
import bundledFixture from "../../../fixtures/ferroehr-sandbox.json";
import { readDotenvFiles } from "../config/env-origin";
import { type LauncherRuntime, parseLauncherRuntime } from "../config/launcher-runtime";
import { type ConfigInputs, collectConfigProblems } from "../config/problems";
import { errorNameOf, serverLog } from "../log/logger";

/** The dotenv file `pnpm start` loads with Node's `--env-file-if-exists`, from the working directory. */
export const START_DOTENV_FILES: readonly string[] = [".env"];

/**
 * Returns the inputs of the running server: its environment, its disk, its build's defaults and
 * the dotenv file `pnpm start` loaded, so a problem names where each variable came from.
 */
export async function runtimeConfigInputs(dir: string = process.cwd()): Promise<ConfigInputs> {
  const readTextFile = (path: string) => readFile(path, "utf8");
  return {
    env: process.env,
    readTextFile,
    dotenvFiles: await readDotenvFiles(START_DOTENV_FILES, (name) =>
      readTextFile(resolve(dir, name)),
    ),
    bundledFixture,
    buildDefaults: {
      version: import.meta.env.LAUNCHER_BUILD_VERSION,
      revision: import.meta.env.LAUNCHER_BUILD_REVISION,
    },
  };
}

/** Collects the configuration problems; {@link collectConfigProblems} unless a test injects one. */
export type CollectProblems = (inputs: ConfigInputs) => Promise<readonly string[]>;

/**
 * Checks the whole configuration when the server starts, and stops the process with every
 * problem at once when any is refused, so a bad configuration never waits for a request.
 *
 * A check that fails for any other reason stops the process too, printing only the error's
 * name, so the server never starts on a configuration it could not check.
 */
export async function checkConfigAtStartup(
  exit: (code: number) => never = process.exit,
  inputs: ConfigInputs | Promise<ConfigInputs> = runtimeConfigInputs(),
  collect: CollectProblems = collectConfigProblems,
): Promise<void> {
  let problems: readonly string[];
  let runtime: LauncherRuntime;
  try {
    const resolved = await inputs;
    problems = await collect(resolved);
    const parsed = parseLauncherRuntime(resolved.env);
    // NOTE: no specification governs this: our own design; a refused LAUNCHER_RUNTIME is one
    // of the problems, and its fix names the local setup, which leaves the variable unset.
    runtime = parsed.ok ? parsed.value : "local";
  } catch (error) {
    // NOTE: no specification governs this: our own design. Nitro only logs a rejected plugin
    // promise, so a check that throws would leave the server running: fail closed instead,
    // and print no message or stack, which may quote a secret's value.
    serverLog.log({ event: "startup.check-failed", error: errorNameOf(error) });
    exit(1);
  }
  if (problems.length > 0) {
    // NOTE: no specification governs this: our own design; each line names a variable and its
    // fix, never a secret's value.
    serverLog.log({ event: "startup.refused", problems, runtime });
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
