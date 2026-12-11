// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type CdrAnswer, type CdrClient, CdrError } from "./client";
import type { CdrConfig } from "./config";
import {
  type ItsRestVersion,
  optionsSchema,
  SUPPORTED_ITS_REST_VERSIONS,
  supportedItsRestVersion,
} from "./its-rest-version";

/** Returns the ITS-REST release of the configured CDR, or `undefined` while it is unknown. */
export type ItsRestVersionSource = () => Promise<ItsRestVersion | undefined>;

/**
 * Creates the source of the configured CDR's ITS-REST release: `CDR_ITS_REST_VERSION` when it is
 * set, else the `restapi_specs_version` the CDR answers to `OPTIONS {base}/`.
 *
 * A release read from the CDR is kept for the life of the process; a failed read is not, so the
 * next call asks again, and concurrent calls share one request. A failure is logged by its kind
 * alone, never with a body.
 */
export function itsRestVersionSource(
  config: Pick<CdrConfig, "itsRestVersion">,
  client: CdrClient,
  warn: (line: string) => void = console.warn,
): ItsRestVersionSource {
  const configured = config.itsRestVersion;
  if (configured !== undefined) return () => Promise.resolve(configured);
  let detected: ItsRestVersion | undefined;
  let pending: Promise<ItsRestVersion | undefined> | undefined;
  return () => {
    if (detected !== undefined) return Promise.resolve(detected);
    pending ??= detect(client, warn).then(
      (version) => {
        detected = version;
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
