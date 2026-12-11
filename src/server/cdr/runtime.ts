// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { readFile } from "node:fs/promises";
import { systemClock } from "../clock";
import { type CdrClient, createCdrClient } from "./client";
import { type CdrConfig, loadCdrConfig } from "./config";
import { transportFetch } from "./fetch";
import { configuredVersionSource, type ItsRestVersionSource } from "./version";

let config: Promise<CdrConfig> | undefined;
let version: Promise<ItsRestVersionSource> | undefined;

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

/**
 * Returns a {@link CdrClient} for the configured CDR, with its connect and request timeouts and
 * every answer capped at `CDR_MAX_RESPONSE_BYTES`.
 */
export async function getCdrClient(): Promise<CdrClient> {
  const config = await getCdrConfig();
  return createCdrClient(config, transportFetch(config, undefined, config.maxResponseBytes));
}

/** Returns the source of the configured CDR's ITS-REST release, created on the first call. */
export function getCdrVersionSource(): Promise<ItsRestVersionSource> {
  version ??= getCdrConfig().then((loaded) => configuredVersionSource(loaded, systemClock));
  return version;
}
