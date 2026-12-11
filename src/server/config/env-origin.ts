// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { parseEnv } from "node:util";
import type { ReadTextFile } from "./secret-source";

/** One dotenv file the server's environment was loaded from: its name and what it sets. */
export interface DotenvFile {
  readonly name: string;
  readonly values: Readonly<Record<string, string | undefined>>;
}

/**
 * Reads the dotenv files that exist among `names`, in the order given; a missing file is skipped.
 *
 * @throws The error of `readTextFile` for any failure but a missing file.
 */
export async function readDotenvFiles(
  names: readonly string[],
  readTextFile: ReadTextFile,
): Promise<readonly DotenvFile[]> {
  const files: DotenvFile[] = [];
  for (const name of names) {
    let text: string;
    try {
      text = await readTextFile(name);
    } catch (error) {
      // NOTE: no specification governs this: our own design; a missing dotenv file sets nothing.
      if (error instanceof Error && "code" in error && error.code === "ENOENT") continue;
      throw error;
    }
    files.push({ name, values: parseEnv(text) });
  }
  return files;
}

/**
 * Says where the variable `name` of `env` came from: the last dotenv file that sets it to the
 * value `env` holds, or else the environment the process was started with.
 *
 * @returns `undefined` when `env` does not set `name`.
 */
export function describeOrigin(
  name: string,
  env: Readonly<Record<string, string | undefined>>,
  dotenvFiles: readonly DotenvFile[],
): string | undefined {
  const value = env[name];
  if (value === undefined) return undefined;
  // NOTE: no specification governs this: our own design; Node's --env-file and Nitro's dotenv
  // loader never override an exported variable, so a value no file holds was exported.
  const file = dotenvFiles.findLast((candidate) => candidate.values[name] === value);
  return file === undefined
    ? `${name} is exported in the environment (run \`unset ${name}\` or open a new terminal)`
    : `${name} is in the dotenv file ${file.name}`;
}

const VARIABLE = /\b(?:LAUNCHER|CDR|REMOTE_CDR)_[A-Z0-9_]*[A-Z0-9]\b|\bPORT\b/g;

/**
 * Appends to a problem where each launcher variable it names and `env` sets came from. Only
 * variable names are added, never a value.
 */
export function withOrigins(
  problem: string,
  env: Readonly<Record<string, string | undefined>>,
  dotenvFiles: readonly DotenvFile[],
): string {
  const names = [...new Set(problem.match(VARIABLE) ?? [])];
  const origins = names.flatMap((name) => describeOrigin(name, env, dotenvFiles) ?? []);
  return origins.length === 0 ? problem : `${problem} (${origins.join("; ")})`;
}
