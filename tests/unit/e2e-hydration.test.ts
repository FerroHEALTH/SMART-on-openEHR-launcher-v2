// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
// The directories whose specs drive the launcher's pages in a browser.
const SPEC_DIRS = ["tests/e2e", "tests/integration"];
// The fixture that waits for hydration, and the only file that may extend Playwright's own test.
const HYDRATION_MODULE = "tests/e2e-support/hydration.ts";

/** Lists the members of each import from `@playwright/test` that are values, not types. */
function playwrightValueImports(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(
    /import\s+(type\s+)?\{([^}]*)\}\s+from\s+"@playwright\/test"/g,
  )) {
    if (match[1] !== undefined) continue;
    for (const member of (match[2] ?? "").split(",")) {
      const name = member.trim();
      if (name !== "" && !name.startsWith("type ")) found.push(name);
    }
  }
  for (const match of source.matchAll(
    /import\s+(?!type\b)(\w+|\*\s+as\s+\w+)\s*,?[^;]*from\s+"@playwright\/test"/g,
  )) {
    found.push(match[1] ?? "");
  }
  return found;
}

/** Names each way a source opens a page that the hydration-aware `page` fixture does not cover. */
function unwrappedPages(source: string): string[] {
  return [...source.matchAll(/\.newPage\(/g)].map(() => "newPage()");
}

function filesIn(dir: string, suffix: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(suffix))
    .map((name) => join(dir, name));
}

const specs = SPEC_DIRS.flatMap((dir) => filesIn(dir, ".spec.ts"));
const support = filesIn("tests/e2e-support", ".ts").filter((file) => file !== HYDRATION_MODULE);

describe("the browser specs act only on a hydrated page (#178)", () => {
  it("finds the specs it checks", () => {
    expect(specs.length).toBeGreaterThan(10);
  });

  it.each(specs)("%s takes test and expect from the hydration fixture", (file) => {
    expect(playwrightValueImports(readFileSync(join(ROOT, file), "utf8"))).toEqual([]);
  });

  it.each(specs)("%s opens no page outside the page fixture", (file) => {
    expect(unwrappedPages(readFileSync(join(ROOT, file), "utf8"))).toEqual([]);
  });

  it.each(support)("%s extends the hydration fixture, not Playwright's own test", (file) => {
    const imported = playwrightValueImports(readFileSync(join(ROOT, file), "utf8")).map(
      (name) => name.split(/\s+as\s+/)[0],
    );
    expect(imported).not.toContain("test");
    expect(imported).not.toContain("*");
  });
});

describe("the import check itself", () => {
  it("flags test and expect imported from @playwright/test", () => {
    expect(
      playwrightValueImports('import { expect, type Page, test } from "@playwright/test";'),
    ).toEqual(["expect", "test"]);
  });

  it("flags a renamed test from @playwright/test", () => {
    expect(playwrightValueImports('import { test as base } from "@playwright/test";')).toEqual([
      "test as base",
    ]);
  });

  it("flags a namespace import of @playwright/test", () => {
    expect(playwrightValueImports('import * as pw from "@playwright/test";')).toEqual(["* as pw"]);
  });

  it("passes type-only imports from @playwright/test", () => {
    expect(
      playwrightValueImports(
        'import { type Page } from "@playwright/test";\nimport type { Locator } from "@playwright/test";',
      ),
    ).toEqual([]);
  });

  it("flags a page opened with newPage", () => {
    expect(unwrappedPages("const other = await context.newPage();")).toEqual(["newPage()"]);
  });
});
