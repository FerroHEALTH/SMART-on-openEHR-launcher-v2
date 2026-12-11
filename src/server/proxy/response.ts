// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { toErrorDescription } from "../authorize/outcome";
import { type CrossOrigin, refuseMethod } from "../http/method-policy";
import { bearerChallenge } from "../userinfo/response";
import type { ProxyFailure } from "./errors";

/** The response headers a browser app on another origin may read from the proxy. */
export const PROXY_EXPOSED_HEADERS = [
  "WWW-Authenticate",
  "ETag",
  "Last-Modified",
  "Location",
  "Preference-Applied",
  "openehr-uri",
  "openehr-version",
  "openehr-item-tag",
  "openehr-version-item-tag",
] as const;

/** Who may call the proxy cross-origin: any origin, with the ITS-REST request headers. */
export const PROXY_CROSS_ORIGIN: CrossOrigin = {
  // NOTE: no specification governs the preflight grant: our own design; a SMART app runs on its
  // own origin, and these are the ITS-REST 1.1.0 request headers the proxy forwards.
  kind: "any-origin",
  allowHeaders: [
    "Authorization",
    "Content-Type",
    "Accept",
    "If-Match",
    "Prefer",
    "openehr-version",
    "openehr-audit-details",
    "openehr-template-id",
    "openehr-item-tag",
    "openehr-version-item-tag",
    "openehr-ehr-id",
  ],
};

/** Returns the CORS headers every proxy answer carries. */
export function corsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": PROXY_EXPOSED_HEADERS.join(", "),
  };
}

function json(
  status: number,
  body: object,
  extra: Record<string, string> = {},
  contentType = "application/json",
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...corsHeaders(),
      ...extra,
    },
  });
}

/**
 * Builds an RFC 9457 problem details answer of the proxy, with the CORS headers and no cache.
 */
export function problemResponse(status: number, title: string, detail: string): Response {
  // NOTE: RFC 9457 §3: a problem details object with type, title, status and detail; the
  // detail names the cause and never the CDR credential.
  return json(
    status,
    { type: "about:blank", title, status, detail: toErrorDescription(detail) },
    {},
    "application/problem+json",
  );
}

/**
 * Maps a proxy refusal to its HTTP response, in one place (RFC 6750 §3; RFC 9110 §15).
 *
 * `realm` is the proxy base of the request's issuer; `method` is the request method, for a 405.
 */
export function toProxyResponse(failure: ProxyFailure, realm: string, method: string): Response {
  switch (failure.kind) {
    case "no-token":
      // NOTE: RFC 6750 §3.1: a request without authentication "SHOULD NOT include an error code
      // or other error information".
      return json(401, {}, { "WWW-Authenticate": bearerChallenge(realm) });
    case "invalid_request":
    case "invalid_token": {
      const description = toErrorDescription(failure.description);
      return json(
        failure.kind === "invalid_request" ? 400 : 401,
        { error: failure.kind, error_description: description },
        {
          "WWW-Authenticate": bearerChallenge(realm, {
            error: failure.kind,
            error_description: description,
          }),
        },
      );
    }
    case "insufficient_scope": {
      const description = toErrorDescription(failure.description);
      const scope = failure.scope === undefined ? {} : { scope: failure.scope };
      return json(
        403,
        { error: failure.kind, error_description: description, ...scope },
        {
          "WWW-Authenticate": bearerChallenge(realm, {
            error: failure.kind,
            error_description: description,
            ...scope,
          }),
        },
      );
    }
    case "not-found":
      return json(404, { error_description: toErrorDescription(failure.description) });
    case "method":
      return refuseMethod(method, { declared: failure.allowed, crossOrigin: PROXY_CROSS_ORIGIN });
    case "too-large":
      return problemResponse(413, "Content Too Large", failure.description);
    case "bad-gateway":
      return problemResponse(502, "Bad Gateway", failure.description);
    case "gateway-timeout":
      return problemResponse(504, "Gateway Timeout", failure.description);
    case "busy": {
      // NOTE: RFC 9110 §15.6.4: a 503 for a temporary overload, with Retry-After (§10.2.3).
      const answer = problemResponse(503, "Service Unavailable", failure.description);
      answer.headers.set("Retry-After", "1");
      return answer;
    }
    case "too-many-requests": {
      // NOTE: RFC 9110 §10.2.3: Retry-After says how many seconds to wait (SSRF R15).
      const answer = problemResponse(429, "Too Many Requests", failure.description);
      answer.headers.set("Retry-After", String(failure.retryAfterSeconds));
      return answer;
    }
    default: {
      const unreachable: never = failure;
      return unreachable;
    }
  }
}
