// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { IMPLEMENTED_FEATURES } from "../discovery/features";
import type { IssuerPath } from "../discovery/handler";
import { getKeyRing } from "../keys/runtime";
import { systemResolver } from "../outbound/guarded-get";
import { getRemoteContext } from "../remote-cdr/runtime";
import { SpentIdStore } from "../spent-ids";
import { createJwksSource, JWKS_POLICY, type JwksSource } from "./jwks-source";
import { toTokenResponse } from "./response";
import { token } from "./token";

/**
 * The process's store of spent ids, shared by the token and introspection endpoints, so a family
 * the token endpoint revokes is inactive at introspection.
 */
// NOTE: decision D2: one in-process store for the life of the process, so the launcher runs as
// one replica; no specification governs the store: our own design.
export const spent = new SpentIdStore();
let jwks: JwksSource | undefined;

/** Returns the process's JWKS source for client assertions, created on first use. */
export function getJwksSource(): JwksSource {
  jwks ??= createJwksSource({
    policy: { ...JWKS_POLICY, ownHosts: [new URL(getLauncherOrigin()).hostname] },
    resolve: systemResolver,
    clock: systemClock,
  });
  return jwks;
}

/** Answers a token request with the process's origin, keys, clock, features and spent ids. */
export async function serveTokenNow(request: Request, path: IssuerPath): Promise<Response> {
  const { sealing, signing } = await getKeyRing();
  const outcome = await token(request, path, {
    origin: getLauncherOrigin(),
    sealing,
    signing,
    clock: systemClock,
    features: IMPLEMENTED_FEATURES,
    remote: await getRemoteContext(),
    spent,
    jwks: getJwksSource(),
  });
  return toTokenResponse(outcome);
}
