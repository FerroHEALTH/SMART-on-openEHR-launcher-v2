// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { Result } from "../../lib/result";
import { toErrorDescription } from "../authorize/outcome";
import type { CrossOrigin } from "../http/method-policy";
import type { UserInfoFailure } from "./errors";
import type { UserInfoBody } from "./userinfo";

// NOTE: OpenID Connect Core 1.0 §5.3: the endpoint "SHOULD support" CORS; the answer describes a
// user, so it is not stored, and a browser app may read the challenge header.
const USERINFO_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "WWW-Authenticate",
  "X-Content-Type-Options": "nosniff",
} as const;

function json(status: number, body: object, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...USERINFO_HEADERS, ...extra },
  });
}

/** Returns an RFC 6750 §3 `Bearer` challenge, with `realm` and the given attributes. */
export function bearerChallenge(realm: string, attributes: Readonly<Record<string, string>> = {}) {
  const params = Object.entries({ realm, ...attributes }).map(
    ([name, value]) => `${name}="${toErrorDescription(value)}"`,
  );
  return `Bearer ${params.join(", ")}`;
}

/**
 * Maps the outcome of a UserInfo request to its HTTP response, in one place (OpenID Connect Core
 * 1.0 §5.3.2, §5.3.3; RFC 6750 §3).
 *
 * `realm` is the UserInfo endpoint the request was made to.
 */
export function toUserInfoResponse(
  outcome: Result<UserInfoBody, UserInfoFailure>,
  realm: string,
): Response {
  if (outcome.ok) return json(200, outcome.value);
  const failure = outcome.error;
  switch (failure.kind) {
    case "no-token":
      // NOTE: RFC 6750 §3.1: a request without authentication "SHOULD NOT include an error code
      // or other error information".
      return json(401, {}, { "WWW-Authenticate": bearerChallenge(realm) });
    case "invalid_request":
    case "invalid_token": {
      const description = toErrorDescription(failure.description);
      const status = failure.kind === "invalid_request" ? 400 : 401;
      return json(
        status,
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
      return json(
        403,
        { error: failure.kind, error_description: description, scope: failure.scope },
        {
          "WWW-Authenticate": bearerChallenge(realm, {
            error: failure.kind,
            error_description: description,
            scope: failure.scope,
          }),
        },
      );
    }
    case "no-issuer":
      return json(404, {
        error: "invalid_request",
        error_description: toErrorDescription(failure.description),
      });
    case "method":
      return json(
        405,
        { error: "invalid_request", error_description: failure.description },
        { Allow: "GET, HEAD, POST, OPTIONS" },
      );
    default: {
      const unreachable: never = failure;
      return unreachable;
    }
  }
}

/**
 * Who may call the UserInfo endpoint cross-origin: any origin, with the `Authorization` header that
 * carries the bearer token and the `Content-Type` of a POST.
 */
export const USERINFO_CROSS_ORIGIN: CrossOrigin = {
  // NOTE: OpenID Connect Core 1.0 §5.3: the endpoint "SHOULD support" CORS for browser clients.
  kind: "any-origin",
  allowHeaders: ["Authorization", "Content-Type"],
};
