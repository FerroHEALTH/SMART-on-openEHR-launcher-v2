// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import { STALE_TIME } from "@/lib/stale-time";
import { launchRequestSchema } from "../../lib/launch/form-request";
import type { LaunchFormValues } from "../../lib/launch/form-values";
import {
  type LaunchCdr,
  type LaunchCdrInput,
  launchCdrInputSchema,
} from "../../lib/launch/launch-cdr";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { IMPLEMENTED_FEATURES } from "../discovery/features";
import { getKeyRing } from "../keys/runtime";
import { getConfiguredPickerLimiter } from "../pickers/rate-limit";
import { bindLaunchToBrowser } from "../remote-cdr/bind-launch";
import { browserRequest } from "../remote-cdr/request";
import { getRemoteContext } from "../remote-cdr/runtime";
import { spent } from "../token/runtime";
import { describeLaunchCdr } from "./launch-cdr";
import { buildLaunchOutput, type LaunchOutput } from "./launch-output";

/**
 * Encodes the launch form values into the launch URL, the issuer and the `launch` value.
 *
 * `POST`, because an inline JWKS can make the values too long for a query string; it writes
 * nothing.
 */
export const encodeLaunch = createServerFn({ method: "POST" })
  .validator(launchRequestSchema)
  .handler(async ({ data }): Promise<LaunchOutput> => {
    const { sealing } = await getKeyRing();
    const origin = getLauncherOrigin();
    const bound = await bindLaunchToBrowser(data, await browserRequest(), {
      remote: await getRemoteContext(),
      sealing,
      clock: systemClock,
      launcherOrigin: origin,
    });
    if (!bound.ok) return { kind: "refused", ...bound.error };
    return buildLaunchOutput(bound.value, { origin, sealing, clock: systemClock });
  });

/** The query keys of the launch area. */
export const launchKeys = {
  all: ["launch"] as const,
  outputs: () => [...launchKeys.all, "output"] as const,
  output: (values: LaunchFormValues) => [...launchKeys.outputs(), values] as const,
  cdrs: () => [...launchKeys.all, "cdr"] as const,
  cdr: (input: LaunchCdrInput) => [...launchKeys.cdrs(), input] as const,
};

/** The query that encodes one set of launch form values. */
export function launchOutputQueryOptions(values: LaunchFormValues) {
  return queryOptions({
    queryKey: launchKeys.output(values),
    queryFn: () => encodeLaunch({ data: values }),
    staleTime: STALE_TIME.launchOutput,
  });
}

/**
 * Names the CDR the proxy forwards a launch's calls to, as the sample app says it, from the
 * launch's `iss` and its access token, which the server verifies as the proxy does.
 *
 * Past the configured-CDR picker limit of the client address it answers 429 with `Retry-After`.
 */
// NOTE: ASVS 5.0 14.2.1: POST, because a GET server function carries its input in the URL and the
// input holds the access token; the body keeps it out of URLs, access logs and HTTP caches.
export const readLaunchCdr = createServerFn({ method: "POST" })
  .validator(launchCdrInputSchema)
  .handler(async ({ data }): Promise<LaunchCdr> => {
    const { sealing, signing } = await getKeyRing();
    const answer = await describeLaunchCdr(data, {
      origin: getLauncherOrigin(),
      sealing,
      signing,
      clock: systemClock,
      features: IMPLEMENTED_FEATURES,
      remote: await getRemoteContext(),
      spent,
      limiter: getConfiguredPickerLimiter(),
      client: (await browserRequest()).clientAddress,
    });
    if (answer.status === 429) {
      // NOTE: RFC 9110 §10.2.3: Retry-After says how many seconds to wait (R24).
      setResponseStatus(429);
      setResponseHeader("Retry-After", String(answer.retryAfterSeconds));
    }
    return answer.cdr;
  });

/**
 * The query that names the CDR of one launch: its issuer and its access token.
 *
 * The key holds the token in this tab's memory only, as the sample app's other reads do; the
 * launcher persists no query cache, and the token never reaches a URL.
 */
export function launchCdrQueryOptions(input: LaunchCdrInput) {
  return queryOptions({
    queryKey: launchKeys.cdr(input),
    queryFn: () => readLaunchCdr({ data: input }),
    staleTime: STALE_TIME.launchCdr,
  });
}
