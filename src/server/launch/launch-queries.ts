// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { launchRequestSchema } from "../../lib/launch/form-request";
import type { LaunchFormValues } from "../../lib/launch/form-values";
import { STALE_TIME } from "../../lib/query-config";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { getKeyRing } from "../keys/runtime";
import { buildLaunchOutput } from "./launch-output";

/**
 * Encodes the launch form values into the launch URL, the issuer and the `launch` value.
 *
 * `POST`, because an inline JWKS can make the values too long for a query string; it writes
 * nothing.
 */
export const encodeLaunch = createServerFn({ method: "POST" })
  .validator(launchRequestSchema)
  .handler(async ({ data }) => {
    const { sealing } = await getKeyRing();
    return buildLaunchOutput(data, { origin: getLauncherOrigin(), sealing, clock: systemClock });
  });

/** The query keys of the launch area. */
export const launchKeys = {
  all: ["launch"] as const,
  outputs: () => [...launchKeys.all, "output"] as const,
  output: (values: LaunchFormValues) => [...launchKeys.outputs(), values] as const,
};

/** The query that encodes one set of launch form values. */
export function launchOutputQueryOptions(values: LaunchFormValues) {
  return queryOptions({
    queryKey: launchKeys.output(values),
    queryFn: () => encodeLaunch({ data: values }),
    staleTime: STALE_TIME.launchOutput,
  });
}
