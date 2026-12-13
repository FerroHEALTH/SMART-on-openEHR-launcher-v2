// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { mutationOptions, type QueryClient, queryOptions } from "@tanstack/react-query";
import type { CdrAboutResult } from "../../lib/pickers/cdr-about";
import { STALE_TIME } from "../../lib/stale-time";
import { pickerKeys } from "../pickers/queries";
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
 * Returns what a passed check read of the CDR's `OPTIONS /` answer, as the launch page's strip
 * shows it; nothing for a check that failed or a CDR that names no `solution`.
 */
export function cdrAboutOfCheck(result: CheckRemoteCdrResult): CdrAboutResult | undefined {
  if (result.outcome !== "passed") return undefined;
  const { report } = result;
  const solution = report.solution?.trim() ?? "";
  if (solution === "") return undefined;
  return {
    ok: true,
    about: {
      solution,
      solutionVersion: report.solutionVersion,
      itsRestVersion: report.version,
    },
    remoteHost: new URL(report.baseUrl).host,
  };
}

/**
 * Returns the mutation options of the compatibility check. A passed check seeds the strip's read
 * of the CDR with the `OPTIONS /` answer it already holds, so the strip does not read the CDR a
 * second time beside the pickers; nothing else is cached or invalidated.
 */
export function checkRemoteCdrMutation(
  run: (options: { data: CheckRemoteCdrInput }) => Promise<CheckRemoteCdrResult>,
  queryClient: QueryClient,
) {
  return mutationOptions<CheckRemoteCdrResult, Error, CheckRemoteCdrInput>({
    mutationKey: remoteCdrKeys.check(),
    mutationFn: (data) => run({ data }),
    onSuccess: (result, input) => {
      const about = cdrAboutOfCheck(result);
      if (about === undefined || result.outcome !== "passed") return;
      const key = pickerKeys.cdrAbout({
        kind: "remote",
        auth: input.credential.kind,
        descriptor: result.descriptor,
      });
      queryClient.setQueryData(key, about);
    },
  });
}
