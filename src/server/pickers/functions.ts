// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import type { z } from "zod";
import { ehrIdSchema, episodeIdSchema } from "../../lib/launch/ids";
import type { CdrAboutResult } from "../../lib/pickers/cdr-about";
import type { CdrProblem, PickerPractitioner } from "../../lib/pickers/types";
import { getCdrClient } from "../cdr/runtime";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { getFixture } from "../fixture/runtime";
import { getKeyRing } from "../keys/runtime";
import { newRequestId, type PickerRead, type RequestId, serverLog } from "../log/logger";
import { browserRequest } from "../remote-cdr/request";
import { getPickerLimiter, getRemoteContext } from "../remote-cdr/runtime";
import { readCdrAbout } from "./cdr-about";
import { checkEhr, listEhrs, REMOTE_DISCOVERY_LIMIT } from "./ehrs";
import { checkEpisode, listEpisodes } from "./episodes";
import { getConfiguredPickerLimiter } from "./rate-limit";
import { remoteProblem } from "./remote";
import { type PickerSource, pickerCdrSchema, pickerSource } from "./source";

/** Logs a failed CDR read with its kind only, never a credential, a host or a body. */
function logProblem<T extends { ok: boolean; problem?: CdrProblem }>(
  read: PickerRead,
  requestId: RequestId,
  result: T,
): T {
  if (!result.ok && result.problem !== undefined) {
    serverLog.log({ event: "pickers.read-failed", requestId, read, problem: result.problem.kind });
  }
  return result;
}

/** Reads with the CDR the input names, or answers the problem that stops it. */
async function withSource<T extends { ok: boolean; problem?: CdrProblem }>(
  read: PickerRead,
  input: z.output<typeof pickerCdrSchema>,
  run: (source: PickerSource) => Promise<T>,
): Promise<T | { readonly ok: false; readonly problem: CdrProblem }> {
  const requestId = newRequestId();
  const request = await browserRequest();
  const source = await pickerSource(input, {
    configured: getCdrClient,
    fixture: getFixture,
    remote: await getRemoteContext(),
    sealing: (await getKeyRing()).sealing,
    clock: systemClock,
    cookieHeader: request.cookieHeader,
    request,
    launcherOrigin: getLauncherOrigin(),
    limiter: await getPickerLimiter(),
    configuredLimiter: getConfiguredPickerLimiter(),
  });
  if (!source.ok) {
    const { retryAfterSeconds, ...problem } = source.error;
    if (retryAfterSeconds !== undefined) {
      // NOTE: RFC 9110 §10.2.3: Retry-After says how many seconds to wait (#248, R24).
      setResponseStatus(429);
      setResponseHeader("Retry-After", String(retryAfterSeconds));
    }
    return logProblem(read, requestId, { ok: false, problem });
  }
  const result = await run(source.value);
  const remote = source.value.remote;
  return logProblem(
    read,
    requestId,
    remote === undefined || result.ok || result.problem === undefined
      ? result
      : { ...result, problem: remoteProblem(result.problem, remote) },
  );
}

function remoteRead(source: PickerSource) {
  return source.remote === undefined ? undefined : { discoveryLimit: REMOTE_DISCOVERY_LIMIT };
}

/** Lists the EHRs of the EHR picker (fixture EHRs confirmed by the CDR, plus AQL discovery). */
export const listPickerEhrs = createServerFn({ method: "GET" })
  .validator(pickerCdrSchema)
  .handler(({ data }) =>
    withSource("ehr-list", data, (source) =>
      listEhrs(source.client, source.fixture, systemClock, remoteRead(source)),
    ),
  );

/** Checks an `ehr_id` typed by hand against the CDR. */
export const checkPickerEhr = createServerFn({ method: "GET" })
  .validator(pickerCdrSchema.extend({ ehrId: ehrIdSchema }))
  .handler(({ data }) =>
    withSource("ehr-check", data, (source) =>
      checkEhr(source.client, source.fixture, data.ehrId, systemClock, remoteRead(source)),
    ),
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
  .validator(pickerCdrSchema.extend({ ehrId: ehrIdSchema }))
  .handler(({ data }) =>
    withSource("episode-list", data, (source) =>
      listEpisodes(source.client, source.fixture, data.ehrId, remoteRead(source)),
    ),
  );

/**
 * Reads the name and version the picker CDR gives in its `OPTIONS /` answer, for the launch
 * page's "What your app connects to" strip; a CDR the developer named also gives its host.
 */
export const describePickerCdr = createServerFn({ method: "GET" })
  .validator(pickerCdrSchema)
  .handler(({ data }) =>
    withSource("cdr-about", data, async (source): Promise<CdrAboutResult> => {
      const result = await readCdrAbout(source.client);
      if (!result.ok || source.remote === undefined) return result;
      return { ...result, remoteHost: new URL(source.remote.baseUrl).host };
    }),
  );

/** Checks an `episodeId` typed by hand against the EHR's directory. */
export const checkPickerEpisode = createServerFn({ method: "GET" })
  .validator(pickerCdrSchema.extend({ ehrId: ehrIdSchema, episodeId: episodeIdSchema }))
  .handler(({ data }) =>
    withSource("episode-check", data, (source) =>
      checkEpisode(source.client, data.ehrId, data.episodeId, remoteRead(source)),
    ),
  );
