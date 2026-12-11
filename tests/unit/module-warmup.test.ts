// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// This file holds the patterns as text, so it leaves itself out.
const TEST_FILES = globSync(["src/**/*.test.{ts,tsx}", "tests/unit/**/*.test.{ts,tsx}"]).filter(
  (file) => !file.endsWith("module-warmup.test.ts"),
);

const RESETS_MODULES = /\bvi\.resetModules\(\)/;
const DYNAMIC_IMPORT = /await import\("([^"]+)"\)/g;
// A beforeAll that imports the module and resets the registry, under a limit of its own.
const WARM_UP =
  /beforeAll\(async \(\) => \{\s*await import\("([^"]+)"\);\s*vi\.resetModules\(\);\s*\}, [\d_]+\)/g;

/** Returns each module a file re-imports after `vi.resetModules` without a `beforeAll` warm-up. */
function coldImports(source: string): string[] {
  if (!RESETS_MODULES.test(source)) return [];
  const specifiers = (pattern: RegExp) =>
    new Set(Array.from(source.matchAll(pattern), (match) => match[1] ?? ""));
  const warmed = specifiers(WARM_UP);
  return [...specifiers(DYNAMIC_IMPORT)].filter((specifier) => !warmed.has(specifier));
}

describe("module re-imports in tests", () => {
  it("finds the test files to check, the runtime tests among them", () => {
    expect(TEST_FILES).toContain("src/server/authorize/steps/runtime.test.ts");
  });

  it("flags a re-import without a warm-up and passes one with it", () => {
    const cold = 'afterEach(() => { vi.resetModules(); });\nawait import("./runtime");';
    const warm = `beforeAll(async () => {\n  await import("./runtime");\n  vi.resetModules();\n}, 60_000);\n${cold}`;
    expect(coldImports(cold)).toEqual(["./runtime"]);
    expect(coldImports(warm)).toEqual([]);
  });

  // The default 10-second hook limit was not enough: under three parallel suites the warm-up of
  // authorize/runtime timed out once in 76 runs (#148), while steps/runtime, which imports the
  // same graph under its own limit, took 10.5 s in that run and passed.
  it("flags a warm-up that runs under the default hook limit", () => {
    const bare = 'beforeAll(async () => {\n  await import("./runtime");\n  vi.resetModules();\n});';
    expect(coldImports(`${bare}\nafterEach(() => { vi.resetModules(); });`)).toEqual(["./runtime"]);
  });

  // A first import pays the Vite transform of the module graph, which under CPU load took over
  // the 5-second test limit inside a test body (#118); a beforeAll pays it under the hook limit.
  it("warms every module a test re-imports after vi.resetModules in a beforeAll", () => {
    const offenders = TEST_FILES.flatMap((file) =>
      coldImports(readFileSync(file, "utf8")).map((specifier) => `${file}: ${specifier}`),
    );
    expect(offenders).toEqual([]);
  });
});
