// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { cdrEndpointFlags } from "../cdr/config";
import { getCdrConfig } from "../cdr/runtime";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { getPeople } from "../demo/runtime";
import { IMPLEMENTED_FEATURES } from "../discovery/features";
import type { IssuerPath } from "../discovery/handler";
import { getKeyRing } from "../keys/runtime";
import { getRemoteContext } from "../remote-cdr/runtime";
import { spent } from "../token/runtime";
import { routeProxyRequest, serveProxy } from "./proxy";

/** Answers a proxy request with the process's origin, keys, clock, CDR, demo users and spent ids. */
export async function serveProxyNow(request: Request, path: IssuerPath): Promise<Response> {
  const { sealing, signing } = await getKeyRing();
  return serveProxy(request, path, {
    origin: getLauncherOrigin(),
    sealing,
    signing,
    clock: systemClock,
    features: IMPLEMENTED_FEATURES,
    remote: await getRemoteContext(),
    cdr: await getCdrConfig(),
    people: await getPeople(),
    spent,
  });
}

/**
 * Answers a method no proxy route handler takes (`TRACE`, `CONNECT`, `PATCH`, …) at once: 405
 * with the resource's `Allow`, 501 for a method RFC 9110 does not define, 404 off ITS-REST.
 *
 * `from-url` reads the `/sim/{code}` segment from the request URL, for a handler without params.
 *
 * @throws Error when the method maps to an endpoint, because then the route lacks its handler.
 */
export function refuseProxyMethodNow(request: Request, path: IssuerPath | "from-url"): Response {
  const issuerPath: IssuerPath =
    path === "from-url"
      ? { kind: "sim", code: new URL(request.url).pathname.split("/")[2] ?? "" }
      : path;
  const route = routeProxyRequest(request, issuerPath, cdrEndpointFlags(process.env));
  if (route.kind === "route") {
    throw new Error(`the proxy route has no handler for ${request.method}`);
  }
  return route.response;
}
