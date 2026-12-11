// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { ENV_SECTIONS, renderEnv, renderExample } from "../../scripts/dev/env-template.ts";

const names = ENV_SECTIONS.flatMap((section) => section.variables.map((variable) => variable.name));

/** Returns the variable names the configuration table of docs/architecture.md §4 lists. */
async function architectureVariables(): Promise<string[]> {
  const text = await readFile("docs/architecture.md", "utf8");
  const start = text.indexOf("## 4. The configuration model");
  const end = text.indexOf("## 5.", start);
  const section = text.slice(start, end);
  return [...section.matchAll(/^\| `([A-Z0-9_]+)` \|/gm)].map((match) => match[1] ?? "");
}

describe("the .env template", () => {
  it("lists exactly the variables of the configuration table, once each", async () => {
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual((await architectureVariables()).sort());
  });

  it("matches the tracked .env.example (run node scripts/dev/write-env-example.ts)", async () => {
    expect(await readFile(".env.example", "utf8")).toBe(renderExample());
  });

  it("refuses to render a secret as both a value and a _FILE, which stops the server", () => {
    expect(() =>
      renderEnv({ LAUNCHER_SEAL_KEY: "made-up", LAUNCHER_SEAL_KEY_FILE: "made-up-file" }, "#"),
    ).toThrow("LAUNCHER_SEAL_KEY and LAUNCHER_SEAL_KEY_FILE would both be set: keep one");
  });
});
