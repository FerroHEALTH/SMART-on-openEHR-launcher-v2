// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describeBuildInfoProblem, parseBuildInfo } from "../../lib/build-info";
import { loadCdrConfig } from "../cdr/config";
import { loadFixture } from "../fixture/load";
import { KeyConfigError } from "../keys/key-config-error";
import { loadKeyRing } from "../keys/key-ring";
import { loadRemoteCdrConfig } from "../remote-cdr/config";
import { ConfigError } from "./config-error";
import { type DotenvFile, withOrigins } from "./env-origin";
import {
  describeRuntimeProblem,
  type LauncherRuntime,
  parseLauncherRuntime,
  setupFixOf,
} from "./launcher-runtime";
import { describeOriginProblem, parseLauncherOrigin } from "./origin";
import type { ReadTextFile } from "./secret-source";

/** What the configuration check reads: the environment, the disk and the build's defaults. */
export interface ConfigInputs {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly readTextFile: ReadTextFile;
  /** The bundled launch fixture, as its JSON module parsed it. */
  readonly bundledFixture: unknown;
  /** The `package.json` version and the git commit the build recorded. */
  readonly buildDefaults: {
    readonly version: string | undefined;
    readonly revision: string | undefined;
  };
  /**
   * The dotenv files the environment was loaded from. When given, each problem names where each
   * variable it names came from: a dotenv file, or the environment the process started with.
   */
  readonly dotenvFiles?: readonly DotenvFile[];
}

/**
 * Returns the problems a refused configuration error carries.
 *
 * @throws `error` itself when it is not a {@link ConfigError} or a {@link KeyConfigError}.
 */
export function problemsOf(error: unknown): readonly string[] {
  if (error instanceof ConfigError || error instanceof KeyConfigError) return error.problems;
  throw error;
}

async function check(step: () => unknown): Promise<readonly string[]> {
  try {
    await step();
    return [];
  } catch (error) {
    return problemsOf(error);
  }
}

/**
 * Checks the whole configuration and returns every problem, each naming its variable, in the
 * order runtime, origin, build, keys, CDR, fixture, remote CDR; an empty list means the server can
 * start.
 *
 * Each area is checked even when an earlier one failed, so one run shows every problem.
 *
 * @throws The error of a check that failed for a reason other than the configuration.
 */
export async function collectConfigProblems(inputs: ConfigInputs): Promise<readonly string[]> {
  const { env, readTextFile } = inputs;
  const runtime = parseLauncherRuntime(env);
  const origin = parseLauncherOrigin(env);
  const build = parseBuildInfo({
    version: env["LAUNCHER_VERSION"] || inputs.buildDefaults.version,
    revision: env["LAUNCHER_REVISION"] || inputs.buildDefaults.revision,
  });
  const rest = await Promise.all([
    check(() => loadKeyRing(env, readTextFile)),
    check(() => loadCdrConfig(env, readTextFile)),
    check(() => loadFixture(env, readTextFile, inputs.bundledFixture)),
    check(() => loadRemoteCdrConfig(env, readTextFile)),
  ]);
  const problems = [
    ...(runtime.ok ? [] : [describeRuntimeProblem(runtime.error)]),
    ...(origin.ok ? [] : [describeOriginProblem(origin.error)]),
    ...(build.ok ? [] : [describeBuildInfoProblem(build.error)]),
    ...rest.flat(),
  ];
  const { dotenvFiles } = inputs;
  if (dotenvFiles === undefined) return problems;
  return problems.map((problem) => withOrigins(problem, env, dotenvFiles));
}

/**
 * Describes the problems for the console, each followed by how to fix it where the server runs.
 *
 * The messages name variables and files, never a secret's value.
 */
export function describeConfigProblems(
  problems: readonly string[],
  runtime: LauncherRuntime,
): string {
  const count =
    problems.length === 1 ? "1 configuration problem" : `${problems.length} configuration problems`;
  const fix = setupFixOf(runtime);
  const lines = problems.map((problem) => `  - ${problem}\n    fix: ${fix}`);
  return [`the launcher cannot start: ${count}`, ...lines].join("\n");
}
