// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

/** A file-name-safe stamp that keeps parallel runs from overwriting each other's report. */
function runStamp(): string {
  return `${new Date().toISOString().replaceAll(":", "-")}-${process.pid}`;
}

export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [viteReact()],
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}", "tests/unit/**/*.test.{ts,tsx}"],
    // One JUnit file per run, so an intermittent failure names its file and seed after the
    // terminal output is gone (#148). The directory is git-ignored; CI uploads it.
    reporters: ["default", ["junit", { outputFile: `.vitest-reports/unit-${runStamp()}.xml` }]],
    coverage: {
      provider: "v8",
      // Unit coverage gates the core (.claude/rules/testing.md); routes and components are
      // covered by the e2e journeys.
      include: ["src/server/**/*.ts", "src/lib/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/lib/utils.ts"],
      thresholds: { lines: 90, functions: 90, branches: 90, statements: 90 },
    },
  },
});
