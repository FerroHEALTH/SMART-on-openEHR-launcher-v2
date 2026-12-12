// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig, type Plugin, runnerImport } from "vite";

/** Returns the `version` field of `package.json`. */
function packageVersion(): string {
  const manifest: unknown = JSON.parse(readFileSync("package.json", "utf8"));
  if (typeof manifest === "object" && manifest !== null && hasStringVersion(manifest)) {
    return manifest.version;
  }
  throw new Error("package.json has no string version");
}

function hasStringVersion(value: object): value is { version: string } {
  return "version" in value && typeof value.version === "string";
}

/**
 * Returns the commit the source was built from, or an empty string when the build runs outside a
 * git checkout (the image's build stage has no `.git`), so the server reports it as unknown.
 */
function gitRevision(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // NOTE: no specification governs this: our own design; no checkout means an unknown commit.
    return "";
  }
}

/**
 * Returns the output and build directories of one e2e run when `LAUNCHER_BUILD_DIR` names them,
 * so two runs in one checkout never rebuild under each other's server
 * (https://nitro.build/config/directories#output).
 */
function e2eBuildDirs(): { output: { dir: string }; buildDir: string } | Record<never, never> {
  const dir = process.env["LAUNCHER_BUILD_DIR"];
  if (dir === undefined || dir === "") return {};
  return { output: { dir: `${dir}/output` }, buildDir: `${dir}/nitro` };
}

/**
 * Returns the port of `pnpm dev`: `PORT` from the environment or `.env`, or 3000.
 *
 * @throws Error when `PORT` is set and is not a TCP port number.
 */
function devPort(): number {
  const value = process.env["PORT"];
  if (value === undefined || value === "") return 3000;
  const port = Number(value);
  if (!/^[1-9][0-9]{0,4}$/.test(value) || port > 65_535) {
    throw new Error(
      `PORT must be a TCP port from 1 to 65535, not "${value}": run \`pnpm configure\``,
    );
  }
  return port;
}

/**
 * Checks the whole configuration before `pnpm dev` starts its server, and ends the dev server
 * with every problem at once, so the Nitro worker never restarts on a refused configuration.
 */
function checkConfigBeforeDev(): Plugin {
  return {
    name: "launcher:check-config",
    apply: "serve",
    async configResolved(config) {
      // The check is server code under src/, so Vite's module runner loads it as it loads the
      // server (`runnerImport`, exported by the pinned Vite 8.4 and marked experimental there).
      const { module: check } = await runnerImport<typeof import("./src/server/config/problems")>(
        "./src/server/config/problems.ts",
      );
      const { module: origin } = await runnerImport<
        typeof import("./src/server/config/env-origin")
      >("./src/server/config/env-origin.ts");
      const readTextFile = (path: string) => readFile(path, "utf8");
      const problems = await check.collectConfigProblems({
        env: process.env,
        readTextFile,
        // The files Nitro's Vite plugin loads into process.env, never over an exported variable
        // (nitro/dist/vite.mjs, `dotenvFileNames`), so a problem names where each value came from.
        dotenvFiles: await origin.readDotenvFiles(
          [".env", ".env.local", `.env.${config.mode}`, `.env.${config.mode}.local`],
          (name) => readTextFile(resolve(config.root, name)),
        ),
        bundledFixture: JSON.parse(await readFile("fixtures/ferroehr-sandbox.json", "utf8")),
        buildDefaults: { version: packageVersion(), revision: gitRevision() },
      });
      if (problems.length > 0) {
        // `pnpm dev` runs from a checkout, never from the image.
        console.error(check.describeConfigProblems(problems, "local"));
        process.exit(1);
      }
    },
  };
}

export default defineConfig({
  server: {
    port: devPort(),
    strictPort: true,
    // Agent worktrees under .claude/worktrees/ are whole checkouts; watching them would reload
    // the dev server whenever one of them changes.
    watch: { ignored: ["**/.claude/worktrees/**"] },
  },
  resolve: { tsconfigPaths: true },
  // The local build's version and commit; the image's LAUNCHER_VERSION and LAUNCHER_REVISION
  // override them at runtime (src/server/build-info/runtime.ts).
  define: {
    "import.meta.env.LAUNCHER_BUILD_VERSION": JSON.stringify(packageVersion()),
    "import.meta.env.LAUNCHER_BUILD_REVISION": JSON.stringify(gitRevision()),
  },
  // Start before React (https://tanstack.com/start/latest/docs/framework/react/build-from-scratch),
  // Nitro between them for the Node server in .output/
  // (https://tanstack.com/start/latest/docs/framework/react/guide/hosting).
  // The startup plugin checks the whole configuration before the first request, so a bad one
  // stops the server at once with every problem (https://nitro.build/docs/plugins); in dev,
  // checkConfigBeforeDev does it before the Nitro worker starts.
  plugins: [
    checkConfigBeforeDev(),
    tailwindcss(),
    tanstackStart(),
    nitro({
      ...e2eBuildDirs(),
      plugins: ["./src/server/startup/check-config.ts"],
    }),
    viteReact(),
  ],
});
