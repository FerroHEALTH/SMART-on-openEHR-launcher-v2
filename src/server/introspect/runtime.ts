// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { IMPLEMENTED_FEATURES } from "../discovery/features";
import type { IssuerPath } from "../discovery/handler";
import { getKeyRing } from "../keys/runtime";
import { getJwksSource, spent } from "../token/runtime";
import { serveIntrospection } from "./serve";

/**
 * Answers an introspection request with the process's origin, keys, clock, features, JWKS source
 * and the store of spent ids the token endpoint writes.
 */
export async function serveIntrospectionNow(request: Request, path: IssuerPath): Promise<Response> {
  const { sealing, signing } = await getKeyRing();
  return serveIntrospection(request, path, {
    origin: getLauncherOrigin(),
    sealing,
    signing,
    clock: systemClock,
    features: IMPLEMENTED_FEATURES,
    spent,
    jwks: getJwksSource(),
  });
}
