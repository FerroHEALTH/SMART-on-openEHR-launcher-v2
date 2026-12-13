// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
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
import { getKeyRing } from "../keys/runtime";
import { bindLaunchToBrowser } from "../remote-cdr/bind-launch";
import { browserRequest } from "../remote-cdr/request";
import { getRemoteCdrConfig, getRemoteContext } from "../remote-cdr/runtime";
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

/** Names the CDR the proxy forwards a launch's calls to, as the sample app says it. */
export const readLaunchCdr = createServerFn({ method: "GET" })
  .validator(launchCdrInputSchema)
  .handler(async ({ data }): Promise<LaunchCdr> => {
    const { sealing } = await getKeyRing();
    return describeLaunchCdr(data, {
      origin: getLauncherOrigin(),
      sealing,
      clock: systemClock,
      mode: (await getRemoteCdrConfig()).mode,
    });
  });

/** The query that names the CDR of one launch: its issuer and the CDR its token names. */
export function launchCdrQueryOptions(input: LaunchCdrInput) {
  return queryOptions({
    queryKey: launchKeys.cdr(input),
    queryFn: () => readLaunchCdr({ data: input }),
    staleTime: STALE_TIME.launchCdr,
  });
}
