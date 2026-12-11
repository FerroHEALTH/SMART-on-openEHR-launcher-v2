// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { STALE_TIME } from "../../lib/stale-time";
import { getBuildInfo } from "./runtime";

/** Returns the running build's version and commit; it takes no input. */
export const fetchBuildInfo = createServerFn({ method: "GET" }).handler(() => getBuildInfo());

/** The query keys of the build information, from wide to narrow. */
export const buildInfoKeys = {
  all: ["build-info"] as const,
};

/**
 * The query of the running build's version and commit.
 *
 * The values are fixed for the life of the server process, so the cached answer never goes
 * stale.
 */
export function buildInfoQueryOptions() {
  return queryOptions({
    queryKey: buildInfoKeys.all,
    queryFn: () => fetchBuildInfo(),
    staleTime: STALE_TIME.buildInfo,
  });
}
