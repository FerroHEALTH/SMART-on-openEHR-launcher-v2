// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// NOTE: reliability.md, Secrets and data; Biome noConsole refuses console.* under these trees,
// and this test refuses a direct write to standard output or error outside the one logger.
const ROOT = join(import.meta.dirname, "..", "..");
const TREES = ["src/server", "src/routes", "src/lib"];
const LOGGER = "src/server/log/logger.ts";
const WRITE = /\bprocess\.(stdout|stderr)\b|\bconsole\s*\./;

async function sources(dir: string): Promise<string[]> {
  const entries = await readdir(join(ROOT, dir), { withFileTypes: true, recursive: true });
  return entries
    .filter(
      (entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name),
    )
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)));
}

describe("the one server logger", () => {
  it("is the only server code that writes to the console or to standard output or error", async () => {
    const offenders: string[] = [];
    for (const tree of TREES) {
      for (const file of await sources(tree)) {
        if (file === LOGGER) continue;
        const text = await readFile(join(ROOT, file), "utf8");
        text.split("\n").forEach((line, index) => {
          if (WRITE.test(line)) offenders.push(`${file}:${index + 1}`);
        });
      }
    }
    expect(offenders).toEqual([]);
    // NOTE: it reads every server source file, which takes about 5 s on a busy machine.
  }, 20_000);

  it("writes to standard error itself", async () => {
    expect(await readFile(join(ROOT, LOGGER), "utf8")).toContain("process.stderr.write");
  });
});
