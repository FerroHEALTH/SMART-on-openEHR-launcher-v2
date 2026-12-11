// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { IMPLEMENTED_FEATURES } from "../discovery/features";
import type { IssuerPath } from "../discovery/handler";
import { getKeyRing } from "../keys/runtime";
import { SpentIdStore } from "../spent-ids";
import { toTokenResponse } from "./response";
import { token } from "./token";

// NOTE: decision D2: one in-process store for the life of the process, so the launcher runs as
// one replica; no specification governs the store: our own design.
const spent = new SpentIdStore();

/** Answers a token request with the process's origin, keys, clock, features and spent ids. */
export async function serveTokenNow(request: Request, path: IssuerPath): Promise<Response> {
  const { sealing, signing } = await getKeyRing();
  const outcome = await token(request, path, {
    origin: getLauncherOrigin(),
    sealing,
    signing,
    clock: systemClock,
    features: IMPLEMENTED_FEATURES,
    spent,
  });
  return toTokenResponse(outcome);
}
