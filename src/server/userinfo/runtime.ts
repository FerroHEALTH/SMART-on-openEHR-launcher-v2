// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { syntheticPeople } from "../demo/people";
import { IMPLEMENTED_FEATURES } from "../discovery/features";
import type { IssuerPath } from "../discovery/handler";
import { getKeyRing } from "../keys/runtime";
import { serveUserInfo } from "./serve";

/** Answers a UserInfo request with the process's origin, keys, clock, features and demo users. */
export async function serveUserInfoNow(request: Request, path: IssuerPath): Promise<Response> {
  const { sealing, signing } = await getKeyRing();
  return serveUserInfo(request, path, {
    origin: getLauncherOrigin(),
    sealing,
    signing,
    clock: systemClock,
    features: IMPLEMENTED_FEATURES,
    people: syntheticPeople,
  });
}
