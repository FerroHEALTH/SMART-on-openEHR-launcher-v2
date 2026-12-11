// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ehrIdSchema, episodeIdSchema } from "../../lib/launch/ids";
import type { CdrProblem, PickerPractitioner } from "../../lib/pickers/types";
import { getCdrClient } from "../cdr/runtime";
import { getFixture } from "../fixture/runtime";
import { checkEhr, listEhrs } from "./ehrs";
import { checkEpisode, listEpisodes } from "./episodes";

/** Logs a failed CDR read with its kind only, never a credential or a body. */
function logProblem<T extends { ok: boolean; problem?: CdrProblem }>(read: string, result: T): T {
  if (!result.ok && result.problem !== undefined) {
    console.warn(`pickers: ${read} failed: ${result.problem.kind}`);
  }
  return result;
}

/** Lists the EHRs of the EHR picker (fixture EHRs confirmed by the CDR, plus AQL discovery). */
export const listPickerEhrs = createServerFn({ method: "GET" }).handler(async () =>
  logProblem("EHR list", await listEhrs(await getCdrClient(), await getFixture())),
);

/** Checks an `ehr_id` typed by hand against the CDR. */
export const checkPickerEhr = createServerFn({ method: "GET" })
  .validator(z.object({ ehrId: ehrIdSchema }))
  .handler(async ({ data }) =>
    logProblem("EHR check", await checkEhr(await getCdrClient(), await getFixture(), data.ehrId)),
  );

/** Lists the fixture's practitioners; the CDR holds none. */
export const listPickerPractitioners = createServerFn({ method: "GET" }).handler(
  async (): Promise<PickerPractitioner[]> =>
    (await getFixture()).practitioners.map((practitioner) => ({
      id: practitioner.id,
      name: practitioner.name,
      role: practitioner.role,
    })),
);

/** Lists the episodes of one EHR from its directory on the CDR. */
export const listPickerEpisodes = createServerFn({ method: "GET" })
  .validator(z.object({ ehrId: ehrIdSchema }))
  .handler(async ({ data }) =>
    logProblem(
      "episode list",
      await listEpisodes(await getCdrClient(), await getFixture(), data.ehrId),
    ),
  );

/** Checks an `episodeId` typed by hand against the EHR's directory. */
export const checkPickerEpisode = createServerFn({ method: "GET" })
  .validator(z.object({ ehrId: ehrIdSchema, episodeId: episodeIdSchema }))
  .handler(async ({ data }) =>
    logProblem(
      "episode check",
      await checkEpisode(await getCdrClient(), data.ehrId, data.episodeId),
    ),
  );
