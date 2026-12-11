// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Clock } from "../clock";
import { type CdrAnswer, type CdrClient, CdrError, createCdrClient } from "./client";
import type { CdrConfig } from "./config";
import { transportFetch } from "./fetch";
import {
  type ItsRestVersion,
  optionsSchema,
  SUPPORTED_ITS_REST_VERSIONS,
  supportedItsRestVersion,
} from "./its-rest-version";

/** Returns the ITS-REST release of the configured CDR, or `undefined` while it is unknown. */
export type ItsRestVersionSource = () => Promise<ItsRestVersion | undefined>;

/** How long discovery waits for the CDR's `OPTIONS /` answer, in milliseconds. */
export const VERSION_TIMEOUT_MS = 2_000;

/** How long a failed read of the release holds before the launcher asks the CDR again, in seconds. */
export const VERSION_RETRY_SECONDS = 60;

/**
 * Creates the source of the configured CDR's ITS-REST release: `CDR_ITS_REST_VERSION` when it is
 * set, else the `restapi_specs_version` the CDR answers to `OPTIONS {base}/`.
 *
 * A release read from the CDR is kept for the life of the process; a failed read holds for
 * {@link VERSION_RETRY_SECONDS}, so discovery requests cannot make the launcher send its
 * credential to the CDR on each one, and concurrent calls share one request. A failure is
 * logged by its kind alone, never with a body.
 */
export function itsRestVersionSource(
  config: Pick<CdrConfig, "itsRestVersion">,
  client: CdrClient,
  clock: Clock,
  warn: (line: string) => void = console.warn,
): ItsRestVersionSource {
  const configured = config.itsRestVersion;
  if (configured !== undefined) return () => Promise.resolve(configured);
  let detected: ItsRestVersion | undefined;
  let failedAt: number | undefined;
  let pending: Promise<ItsRestVersion | undefined> | undefined;
  return () => {
    if (detected !== undefined) return Promise.resolve(detected);
    if (failedAt !== undefined && clock.now() < failedAt + VERSION_RETRY_SECONDS) {
      return Promise.resolve(undefined);
    }
    pending ??= detect(client, warn).then(
      (version) => {
        detected = version;
        failedAt = version === undefined ? clock.now() : undefined;
        pending = undefined;
        return version;
      },
      (error: unknown) => {
        pending = undefined;
        throw error;
      },
    );
    return pending;
  };
}

/**
 * Creates the source of the configured CDR's release that the server uses: a client of its own
 * that waits at most {@link VERSION_TIMEOUT_MS} and reads at most `CDR_MAX_RESPONSE_BYTES`.
 */
export function configuredVersionSource(config: CdrConfig, clock: Clock): ItsRestVersionSource {
  // NOTE: no specification governs this: our own design; discovery answers within the short
  // bound while the CDR hangs, and leaves version out.
  const bounded = {
    ...config,
    connectTimeoutMs: Math.min(config.connectTimeoutMs, VERSION_TIMEOUT_MS),
    requestTimeoutMs: VERSION_TIMEOUT_MS,
  };
  const client = createCdrClient(
    bounded,
    transportFetch(bounded, undefined, config.maxResponseBytes),
  );
  return itsRestVersionSource(config, client, clock);
}

const HINT = "discovery leaves version out; set CDR_ITS_REST_VERSION to name the release";

async function detect(
  client: CdrClient,
  warn: (line: string) => void,
): Promise<ItsRestVersion | undefined> {
  let answer: CdrAnswer;
  try {
    answer = await client.options();
  } catch (error) {
    if (!(error instanceof CdrError)) throw error;
    // NOTE: SMART on openEHR, Service Discovery, "Services": version is optional, so a CDR that
    // cannot answer leaves it out of discovery rather than failing it.
    warn(`cdr: OPTIONS / failed (${error.kind}); ${HINT}`);
    return undefined;
  }
  const parsed = answer.kind === "json" ? optionsSchema.safeParse(answer.body) : undefined;
  if (parsed === undefined || !parsed.success) {
    warn(`cdr: OPTIONS / answered without restapi_specs_version; ${HINT}`);
    return undefined;
  }
  const version = supportedItsRestVersion(parsed.data.restapi_specs_version);
  if (version === undefined) {
    warn(
      `cdr: OPTIONS / reports a release outside ${SUPPORTED_ITS_REST_VERSIONS.join(", ")}; ${HINT}`,
    );
  }
  return version;
}
