// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** A page route the method tests call. */
export interface PageRouteCase {
  /** The route id as the route tree names it. */
  readonly routeId: string;
  /** A URL path that reaches the route. */
  readonly path: string;
}

/**
 * Every page route of the launcher. The route-tree test fails when a page is missing here, so the
 * HTTP-level method tests cover each new page.
 */
export const PAGE_ROUTES: readonly PageRouteCase[] = [
  { routeId: "/", path: "/" },
  { routeId: "/sample-app/", path: "/sample-app" },
  { routeId: "/sample-app/launch", path: "/sample-app/launch" },
  { routeId: "/sample-app/callback", path: "/sample-app/callback" },
  { routeId: "/ehr", path: "/ehr" },
];

/** The `Allow` value of every page (RFC 9110 §10.2.1): navigation only. */
export const PAGE_ALLOW = "GET, HEAD, OPTIONS";

/** The methods the tests send that a page refuses; Node's client refuses TRACE and CONNECT. */
export const PAGE_REFUSED_METHODS = ["POST", "PUT", "DELETE"] as const;
