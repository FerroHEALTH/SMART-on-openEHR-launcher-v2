// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { getCdrClient } from "../../cdr/runtime";
import { systemClock } from "../../clock";
import { getLauncherOrigin } from "../../config/runtime";
import { getPeople } from "../../demo/runtime";
import { IMPLEMENTED_FEATURES } from "../../discovery/features";
import { getFixture } from "../../fixture/runtime";
import { getKeyRing } from "../../keys/runtime";
import { remoteStepDirectory } from "../../pickers/remote";
import { getRemoteContext } from "../../remote-cdr/runtime";
import type { AuthorizePath } from "../authorize";
import { cdrStepDirectory } from "./directory";
import { toStepsResponse } from "./response";
import { type StepsContext, serveStepsGet, serveStepsPost } from "./steps";

async function stepsContext(): Promise<StepsContext> {
  const { sealing, signing } = await getKeyRing();
  return {
    origin: getLauncherOrigin(),
    sealing,
    signing,
    clock: systemClock,
    features: IMPLEMENTED_FEATURES,
    remote: await getRemoteContext(),
    people: await getPeople(),
    directory: cdrStepDirectory(
      async () => ({ client: await getCdrClient(), fixture: await getFixture() }),
      systemClock,
    ),
    remoteDirectory: (cdr) => remoteStepDirectory(cdr, getFixture, systemClock),
  };
}

/** Answers a `GET` or `POST` to `{iss}/auth/steps` with the process's keys, clock and origin. */
export async function serveStepsNow(request: Request, path: AuthorizePath): Promise<Response> {
  const context = await stepsContext();
  const result =
    request.method === "POST"
      ? await serveStepsPost(request, path, context)
      : await serveStepsGet(request, path, context);
  return toStepsResponse(result, request.method);
}
