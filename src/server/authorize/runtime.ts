// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { getPeople } from "../demo/runtime";
import { IMPLEMENTED_FEATURES } from "../discovery/features";
import { getKeyRing } from "../keys/runtime";
import { getRemoteContext } from "../remote-cdr/runtime";
import { type AuthorizePath, authorize } from "./authorize";
import { toResponse } from "./response";

/** Answers an authorize request with the process's origin, keys, clock and features. */
export async function serveAuthorizeNow(request: Request, path: AuthorizePath): Promise<Response> {
  const { sealing, signing } = await getKeyRing();
  const outcome = await authorize(request, path, {
    origin: getLauncherOrigin(),
    sealing,
    signing,
    clock: systemClock,
    features: IMPLEMENTED_FEATURES,
    remote: await getRemoteContext(),
    people: await getPeople(),
  });
  return toResponse(outcome, request.method);
}
