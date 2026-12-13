// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { STALE_TIME } from "../../lib/stale-time";
import { getLauncherOrigin } from "../config/runtime";

/** Returns the launcher's external origin, which a page's canonical and preview URLs start with. */
export const fetchLauncherOrigin = createServerFn({ method: "GET" }).handler(
  (): { readonly origin: string } => ({ origin: getLauncherOrigin() }),
);

/** The query keys of the site's own facts, from wide to narrow. */
export const siteKeys = {
  all: ["site"] as const,
  origin: () => [...siteKeys.all, "origin"] as const,
};

/** The query options of the site's own facts. */
export const siteQueries = {
  /** The external origin, from `LAUNCHER_ORIGIN`; fixed for the life of the process. */
  origin: () =>
    queryOptions({
      queryKey: siteKeys.origin(),
      queryFn: () => fetchLauncherOrigin(),
      staleTime: STALE_TIME.launcherOrigin,
    }),
};
