// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { err, ok, type Result } from "../../lib/result";

/**
 * How the server runs, which decides how a person fixes a refused configuration.
 *
 * - `local`: from a checkout, with `pnpm dev` or `pnpm start`, which read `.env`.
 * - `image`: from the launcher's OCI image, whose Dockerfile sets `LAUNCHER_RUNTIME=image`.
 */
export type LauncherRuntime = "local" | "image";

/** The variable the image sets to tell the server it runs from the image. */
export const RUNTIME_VARIABLE = "LAUNCHER_RUNTIME";

/** The command that writes a working `.env` for a local run. */
export const SETUP_COMMAND = "pnpm configure";

const runtimeEnvironmentSchema = z.object({ [RUNTIME_VARIABLE]: z.string().trim().optional() });

/**
 * Parses `LAUNCHER_RUNTIME`: unset or empty is a local run, `image` is the image, and any other
 * value is refused with that value.
 */
export function parseLauncherRuntime(
  env: Readonly<Record<string, string | undefined>>,
): Result<LauncherRuntime, { readonly value: string }> {
  const value = runtimeEnvironmentSchema.parse(env)[RUNTIME_VARIABLE] ?? "";
  if (value === "") return ok("local");
  if (value === "image") return ok("image");
  return err({ value });
}

/** Describes a refused `LAUNCHER_RUNTIME` for the startup error. */
export function describeRuntimeProblem(problem: { readonly value: string }): string {
  return `${RUNTIME_VARIABLE} \`${problem.value}\` is not image: the launcher's image sets it to image, and a run outside the image leaves it unset`;
}

/**
 * Returns the sentence that tells a person how to fix a refused configuration where the server
 * runs: `pnpm configure` and `.env` for a local run, the container's environment and its secret
 * files for the image, which holds neither `pnpm` nor `.env`.
 */
export function setupFixOf(runtime: LauncherRuntime): string {
  // NOTE: no specification governs this: our own design.
  switch (runtime) {
    case "local":
      return `run \`${SETUP_COMMAND}\` to write .env, or change the variable in .env or the environment`;
    case "image":
      return "set the variable in the container's environment, or put a secret in the file its _FILE variable names (a compose secret), then restart the container";
  }
}
