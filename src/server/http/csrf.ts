// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createCsrfMiddleware } from "@tanstack/react-start";

/** The `Sec-Fetch-Site` values the Fetch Metadata Request Headers define. */
const FETCH_SITES: ReadonlySet<string> = new Set([
  "same-origin",
  "same-site",
  "cross-site",
  "none",
]);

/**
 * Says why a server function call failed the origin check, naming the header that decided it in
 * the order the check reads them; no header value but a known `Sec-Fetch-Site` is repeated.
 */
export function csrfRefusalReason(request: Request): string {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null) {
    const shown = FETCH_SITES.has(site) ? site : "an unrecognized value";
    return `Sec-Fetch-Site is ${shown}, not same-origin`;
  }
  if (request.headers.get("origin") !== null) return "its Origin is not the launcher's origin";
  if (request.headers.get("referer") !== null) return "its Referer is not a page of the launcher";
  return "it carries none of Sec-Fetch-Site, Origin and Referer, so its origin cannot be checked";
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
 * {@link csrfRefusalResponse} before its handler runs; page and server route requests pass.
 *
 * `launcherOrigin` is read per request, so the configured origin is used rather than the origin
 * of the request URL, which a TLS-terminating proxy in front of the server would change.
 */
export function createLauncherCsrfMiddleware(launcherOrigin: () => string) {
  // NOTE: OWASP ASVS 5.0 3.5.1 and 3.5.3; W3C Fetch Metadata Request Headers. A call with none of
  // the three headers is refused: every browser the launcher serves sends Sec-Fetch-Site.
  return createCsrfMiddleware({
    filter: (ctx) => ctx.handlerType === "serverFn",
    secFetchSite: "same-origin",
    origin: (value) => value === launcherOrigin(),
    referer: true,
    allowRequestsWithoutOriginCheck: false,
    failureResponse: (ctx) => csrfRefusalResponse(ctx.request),
  });
}
