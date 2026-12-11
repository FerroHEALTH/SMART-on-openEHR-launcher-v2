// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { mutationOptions, queryOptions } from "@tanstack/react-query";
import { STALE_TIME } from "../../lib/stale-time";
import { type CheckRemoteCdrResult, type checkRemoteCdr, getRemoteCdrMode } from "./functions";

/** The query keys of a CDR the developer names. */
export const remoteCdrKeys = {
  all: ["remote-cdr"] as const,
  mode: () => [...remoteCdrKeys.all, "mode"] as const,
  check: () => [...remoteCdrKeys.all, "check"] as const,
};

/** The query options of a CDR the developer names. */
export const remoteCdrQueries = {
  /** Whether the launch form offers a CDR of your own (`REMOTE_CDR_MODE`). */
  mode: () =>
    queryOptions({
      queryKey: remoteCdrKeys.mode(),
      queryFn: () => getRemoteCdrMode(),
      staleTime: STALE_TIME.remoteCdrMode,
    }),
};

/** The input of a compatibility check, as the launch form posts it. */
export type CheckRemoteCdrInput = Parameters<typeof checkRemoteCdr>[0]["data"];

/**
 * Returns the mutation options of the compatibility check. It caches nothing: a check answers
 * for one moment and sets the sealed login cookie, so nothing is invalidated.
 */
export function checkRemoteCdrMutation(
  run: (options: { data: CheckRemoteCdrInput }) => Promise<CheckRemoteCdrResult>,
) {
  return mutationOptions<CheckRemoteCdrResult, Error, CheckRemoteCdrInput>({
    mutationKey: remoteCdrKeys.check(),
    mutationFn: (data) => run({ data }),
  });
}
