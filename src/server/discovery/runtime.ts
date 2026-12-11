// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { getCdrVersionSource } from "../cdr/runtime";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { getKeyRing } from "../keys/runtime";
import { getRemoteContext } from "../remote-cdr/runtime";
import { IMPLEMENTED_FEATURES } from "./features";
import {
  type DiscoveryContext,
  type DiscoveryDocument,
  type IssuerPath,
  serveDiscovery,
  serveSimKeySet,
} from "./handler";

async function context(): Promise<DiscoveryContext> {
  const { sealing } = await getKeyRing();
  return {
    origin: getLauncherOrigin(),
    sealing,
    clock: systemClock,
    features: IMPLEMENTED_FEATURES,
    remote: await getRemoteContext(),
  };
}

/**
 * Answers a discovery request with the process's origin, keys, clock and features, and the ITS-REST
 * release of the configured CDR.
 */
export async function serveDiscoveryNow(
  document: DiscoveryDocument,
  path: IssuerPath,
): Promise<Response> {
  return serveDiscovery(document, path, {
    ...(await context()),
    configuredCdrVersion: await getCdrVersionSource(),
  });
}

/** Answers a key set request under a `/sim/{code}` issuer with the process's keys. */
export async function serveSimKeySetNow(code: string): Promise<Response> {
  return serveSimKeySet(code, await context(), (await getKeyRing()).signing);
}
