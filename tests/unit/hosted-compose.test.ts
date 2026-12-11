// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

// NOTE: no specification governs this: our own design; the public instance reads every secret
// from a mounted file, so its compose file may name only the `_FILE` variables.
const SECRETS = [
  "CDR_PASSWORD",
  "LAUNCHER_SEAL_KEY",
  "LAUNCHER_SEAL_KEY_PREVIOUS",
  "REMOTE_CDR_SEAL_KEY",
  "REMOTE_CDR_SEAL_KEY_PREVIOUS",
] as const;

/** Returns the secret variables a compose file sets as values, in map or list form. */
function secretsSetAsValues(text: string): string[] {
  const found: string[] = [];
  for (const line of text.split("\n")) {
    const match = /^\s*(?:-\s*)?["']?([A-Z0-9_]+)["']?\s*[:=]/.exec(line);
    const name = match?.[1];
    if (name !== undefined && (SECRETS as readonly string[]).includes(name)) found.push(name);
  }
  return found;
}

describe("docker/compose.yml", () => {
  it("defaults to the FerroEHR sandbox CDR with basic sign-in, which needs the login passed in", async () => {
    const text = await readFile("docker/compose.yml", "utf8");
    expect(text).toMatch(
      /^\s*CDR_BASE_URL: \$\{CDR_BASE_URL:-https:\/\/sandbox\.ferroehr\.eu\/ferroehr\/rest\/openehr\/v1\}$/m,
    );
    expect(text).toMatch(/^\s*CDR_AUTH: \$\{CDR_AUTH:-basic\}$/m);
    expect(text).toMatch(/^\s*CDR_USERNAME: \$\{CDR_USERNAME:-\}$/m);
    expect(text).toContain("docker compose --env-file .env -f docker/compose.yml up");
  });
});

describe("deploy/hosted/compose.yml", () => {
  it("sets no secret as a value: CDR_PASSWORD and the sealing keys stay files", async () => {
    const text = await readFile("deploy/hosted/compose.yml", "utf8");
    expect(secretsSetAsValues(text)).toEqual([]);
    expect(text).toMatch(/^\s*CDR_PASSWORD_FILE: \/run\/secrets\//m);
    expect(text).toMatch(/^\s*LAUNCHER_SEAL_KEY_FILE: \/run\/secrets\//m);
  });

  it.each([
    ["a map entry", "      CDR_PASSWORD: hunter2", "CDR_PASSWORD"],
    ["a list entry", "      - LAUNCHER_SEAL_KEY=abc", "LAUNCHER_SEAL_KEY"],
    ["a quoted key", '      "REMOTE_CDR_SEAL_KEY": abc', "REMOTE_CDR_SEAL_KEY"],
    ["an empty value", "      LAUNCHER_SEAL_KEY_PREVIOUS:", "LAUNCHER_SEAL_KEY_PREVIOUS"],
  ])("catches a secret set as %s", (_, line, name) => {
    expect(secretsSetAsValues(`environment:\n${line}\n      CDR_PASSWORD_FILE: /x\n`)).toEqual([
      name,
    ]);
  });
});
