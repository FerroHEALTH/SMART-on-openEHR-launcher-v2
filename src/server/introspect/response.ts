// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { Result } from "../../lib/result";
import { toErrorDescription } from "../authorize/outcome";
import type { CrossOrigin } from "../http/method-policy";
import { bearerChallenge } from "../userinfo/response";
import type { IntrospectFailure } from "./errors";
import type { IntrospectionBody } from "./inspect";

// NOTE: RFC 7662 §2.2: the answer is application/json; it describes a token, so it is not
// stored (RFC 6749 §5.1), and a browser app may read the challenge header.
const INTROSPECT_HEADERS = {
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
    headers: { ...INTROSPECT_HEADERS, ...extra },
  });
}

/**
 * Maps the outcome of an introspection request to its HTTP response, in one place (RFC 7662
 * §2.2, §2.3).
 *
 * `realm` is the introspection endpoint the challenges name.
 */
export function toIntrospectionResponse(
  outcome: Result<IntrospectionBody, IntrospectFailure>,
  realm: string,
): Response {
  if (outcome.ok) return json(200, outcome.value);
  const failure = outcome.error;
  switch (failure.kind) {
    case "invalid_request": {
      const description = toErrorDescription(failure.description);
      const body = { error: failure.kind, error_description: description };
      return failure.bearer
        ? json(400, body, {
            "WWW-Authenticate": bearerChallenge(realm, {
              error: failure.kind,
              error_description: description,
            }),
          })
        : json(400, body);
    }
    case "invalid_client": {
      // NOTE: RFC 7662 §2.3 and RFC 6749 §5.2: failed client credentials are a 401; a Basic
      // attempt gets the Basic challenge, any other the Bearer challenge SMART App Launch permits.
      const challenge =
        failure.challenge === "Basic" ? `Basic realm="${realm}"` : bearerChallenge(realm);
      return json(
        401,
        { error: failure.kind, error_description: toErrorDescription(failure.description) },
        { "WWW-Authenticate": challenge },
      );
    }
    case "invalid_token": {
      // NOTE: RFC 7662 §2.3: an invalid authorizing bearer token is a 401 as RFC 6750 §3 defines.
      const description = toErrorDescription(failure.description);
      return json(
        401,
        { error: failure.kind, error_description: description },
        {
          "WWW-Authenticate": bearerChallenge(realm, {
            error: failure.kind,
            error_description: description,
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
        { Allow: "POST, OPTIONS" },
      );
    default: {
      const unreachable: never = failure;
      return unreachable;
    }
  }
}

/**
 * Who may call the introspection endpoint cross-origin: any origin, with the `Authorization`
 * header of a bearer token or `client_secret_basic` and the `Content-Type` of the form.
 */
export const INTROSPECT_CROSS_ORIGIN: CrossOrigin = {
  // NOTE: no specification governs the preflight: our own design, the same as the token endpoint.
  kind: "any-origin",
  allowHeaders: ["Authorization", "Content-Type"],
};
