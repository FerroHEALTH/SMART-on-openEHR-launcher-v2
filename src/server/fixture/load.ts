// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { parseStrictJson } from "../../lib/json/strict-parse";
import { ConfigError } from "../config/config-error";
import { describeFixtureIssues, type LaunchFixture, launchFixtureSchema } from "./schema";

/** Reads a whole file as UTF-8 text; injected so tests need no disk. */
export type ReadTextFile = (path: string) => Promise<string>;

/**
 * Loads the launch fixture: the file `LAUNCHER_FIXTURE_FILE` names, or the bundled fixture of
 * the public instance when the variable is unset or empty.
 *
 * @param bundled - The bundled fixture as its JSON module parsed it.
 * @throws {@link ConfigError} `invalid-fixture` when the file cannot be read, is not JSON,
 *   repeats a member, or fails {@link launchFixtureSchema}; the message names the source and
 *   every problem with its path.
 */
export async function loadFixture(
  env: Readonly<Record<string, string | undefined>>,
  readTextFile: ReadTextFile,
  bundled: unknown,
): Promise<LaunchFixture> {
  const path = env["LAUNCHER_FIXTURE_FILE"]?.trim();
  if (path === undefined || path === "") {
    return parseFixture(bundled, "the bundled fixture");
  }
  const source = `LAUNCHER_FIXTURE_FILE (${path})`;
  let text: string;
  try {
    text = await readTextFile(path);
  } catch (cause) {
    throw new ConfigError("invalid-fixture", `${source} cannot be read`, { cause });
  }
  const json = parseStrictJson(text);
  if (!json.ok) {
    const problem =
      json.error.kind === "syntax" ? "is not JSON" : `repeats the member \`${json.error.member}\``;
    throw new ConfigError("invalid-fixture", `${source} ${problem}`);
  }
  return parseFixture(json.value, source);
}

function parseFixture(value: unknown, source: string): LaunchFixture {
  const parsed = launchFixtureSchema.safeParse(value);
  if (!parsed.success) {
    throw new ConfigError(
      "invalid-fixture",
      `${source} is not a valid launch fixture: ${describeFixtureIssues(parsed.error)}`,
      { cause: parsed.error },
    );
  }
  return parsed.data;
}
