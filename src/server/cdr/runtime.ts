// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { readFile } from "node:fs/promises";
import { type CdrClient, createCdrClient } from "./client";
import { type CdrConfig, loadCdrConfig } from "./config";

let config: Promise<CdrConfig> | undefined;

/**
 * Returns the configured CDR, loaded from the environment on the first call.
 *
 * The startup plugin calls it before the server serves a request, so a bad CDR configuration
 * stops the server at startup.
 *
 * @throws {@link ConfigError} `invalid-cdr` when the configuration is refused.
 */
export function getCdrConfig(): Promise<CdrConfig> {
  config ??= loadCdrConfig(process.env, (path) => readFile(path, "utf8"));
  return config;
}

/** Returns a {@link CdrClient} for the configured CDR. */
export async function getCdrClient(): Promise<CdrClient> {
  return createCdrClient(await getCdrConfig());
}
