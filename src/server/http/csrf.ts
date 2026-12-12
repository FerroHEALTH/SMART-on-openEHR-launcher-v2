// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createCsrfMiddleware } from "@tanstack/react-start";
import type { CsrfDecider, FetchSite } from "../log/logger";

/** The `Sec-Fetch-Site` values W3C Fetch Metadata Request Headers §2.3 defines. */
const FETCH_SITES: ReadonlySet<string> = new Set<FetchSite>([
  "same-origin",
  "same-site",
  "cross-site",
  "none",
]);

function isFetchSite(value: string): value is FetchSite {
  return FETCH_SITES.has(value);
}

/**
 * What decided a server function call's refusal: the header the check reads first, in its order,
 * and the `Sec-Fetch-Site` value only when it is one of the four defined ones.
 */
export interface CsrfRefusal {
  readonly decidedBy: CsrfDecider;
  readonly fetchSite?: FetchSite | undefined;
}

/** Returns the header that decides the origin check of `request`, in the order the check reads them. */
export function csrfRefusalOf(request: Request): CsrfRefusal {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) {
    return isFetchSite(site)
      ? { decidedBy: "sec-fetch-site", fetchSite: site }
      : { decidedBy: "sec-fetch-site" };
  }
  if (request.headers.get("origin") !== null) return { decidedBy: "origin" };
  if (request.headers.get("referer") !== null) return { decidedBy: "referer" };
  return { decidedBy: "none" };
}

/**
 * Says why a server function call failed the origin check, naming the header that decided it in
 * the order the check reads them; no header value but a known `Sec-Fetch-Site` is repeated.
 */
export function csrfRefusalReason(request: Request): string {
  const refusal = csrfRefusalOf(request);
  switch (refusal.decidedBy) {
    case "sec-fetch-site":
      return `Sec-Fetch-Site is ${refusal.fetchSite ?? "an unrecognized value"}, not same-origin`;
    case "origin":
      return "its Origin is not the launcher's origin";
    case "referer":
      return "its Referer is not a page of the launcher";
    case "none":
      return "it carries none of Sec-Fetch-Site, Origin and Referer, so its origin cannot be checked";
    default: {
      const unreachable: never = refusal.decidedBy;
      return unreachable;
    }
  }
}

/** Returns the 403 a server function call that failed the origin check gets. */
export function csrfRefusalResponse(request: Request): Response {
  const body = `Forbidden: a server function answers the launcher's own pages only, and ${csrfRefusalReason(request)}.\n`;
  return new Response(body, {
    status: 403,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Builds the request middleware that holds every server function call to the launcher's own
 * origin: `Sec-Fetch-Site: same-origin`, or, from a browser that sends no Fetch Metadata, an
 * `Origin` or else a `Referer` of `launcherOrigin()`. Every other call gets
 * {@link csrfRefusalResponse} before its handler runs, after `onRefused` logs it; page and server
 * route requests pass.
 *
 * `launcherOrigin` is read per request, so the configured origin is used rather than the origin
 * of the request URL, which a TLS-terminating proxy in front of the server would change. Both
 * callbacks come from the caller, so this module imports nothing that is server-only.
 */
export function createLauncherCsrfMiddleware(
  launcherOrigin: () => string,
  onRefused: (request: Request) => void,
) {
  // NOTE: ASVS 5.0 3.5.1, 3.5.3; W3C Fetch Metadata §2.3. A call with none of the three headers is
  // refused: a browser without Sec-Fetch-Site (Safari before 16.4) still sends the launcher's
  // Origin on a POST or Referer on a GET, because no page that calls a server function is no-referrer.
  return createCsrfMiddleware({
    filter: (ctx) => ctx.handlerType === "serverFn",
    secFetchSite: "same-origin",
    origin: (value) => value === launcherOrigin(),
    referer: true,
    allowRequestsWithoutOriginCheck: false,
    failureResponse: (ctx) => {
      onRefused(ctx.request);
      return csrfRefusalResponse(ctx.request);
    },
  });
}
