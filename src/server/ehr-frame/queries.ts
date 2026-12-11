// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { STALE_TIME } from "../../lib/stale-time";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { getFixture } from "../fixture/runtime";
import { getKeyRing } from "../keys/runtime";
import { buildEhrFrame } from "./frame";

/** The input of {@link readEhrFrame}: the app URL from the page's query. */
export const ehrFrameInputSchema = z.object({
  app: z.string().max(8192, "must be at most 8192 characters"),
});

/** Reads what the simulated EHR frame shows around the app at an app launch URL. */
export const readEhrFrame = createServerFn({ method: "GET" })
  .validator(ehrFrameInputSchema)
  .handler(async ({ data }) => {
    const { sealing } = await getKeyRing();
    return buildEhrFrame(data.app, {
      origin: getLauncherOrigin(),
      sealing,
      clock: systemClock,
      fixture: await getFixture(),
    });
  });

/** The query keys of the EHR frame. */
export const ehrFrameKeys = {
  all: ["ehr-frame"] as const,
  views: () => [...ehrFrameKeys.all, "view"] as const,
  view: (app: string) => [...ehrFrameKeys.views(), app] as const,
};

/** The query that reads the frame view of one app URL. */
export function ehrFrameQueryOptions(app: string) {
  return queryOptions({
    queryKey: ehrFrameKeys.view(app),
    queryFn: () => readEhrFrame({ data: { app } }),
    staleTime: STALE_TIME.ehrFrame,
  });
}
