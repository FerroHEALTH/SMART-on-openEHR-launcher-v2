// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { Result } from "../../lib/result";
import { toErrorDescription } from "../authorize/outcome";
import type { TokenFailure } from "./errors";
import type { TokenResponseBody } from "./issue";

// NOTE: SMART App Launch 2.2, "Obtain access token": the answer carries "Cache-Control: no-store"
// and "Pragma: no-cache" (RFC 6749 §5.1); any origin may read it, since an app runs on its own.
const TOKEN_HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  Pragma: "no-cache",
  "Access-Control-Allow-Origin": "*",
  "X-Content-Type-Options": "nosniff",
} as const;

function json(status: number, body: object, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...TOKEN_HEADERS, ...extra } });
}

/** Maps the outcome of a token request to its HTTP response, in one place (RFC 6749 §5.1, §5.2). */
export function toTokenResponse(outcome: Result<TokenResponseBody, TokenFailure>): Response {
  if (outcome.ok) return json(200, outcome.value);
  const failure = outcome.error;
  switch (failure.kind) {
    case "oauth": {
      const body = {
        error: failure.error,
        error_description: toErrorDescription(failure.description),
      };
      // NOTE: RFC 6749 §5.2: a client that tried the Authorization header gets 401 with a
      // WWW-Authenticate challenge of the scheme it used; every other error is a 400.
      return failure.basicChallenge
        ? json(401, body, { "WWW-Authenticate": 'Basic realm="token"' })
        : json(400, body);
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

/** Answers a CORS preflight of the token endpoint: a browser app may POST a form to it. */
export function tokenPreflightResponse(): Response {
  // NOTE: no specification governs the preflight: our own design; the Fetch standard's CORS
  // protocol lets an app on its own origin send the Authorization header of client_secret_basic.
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Max-Age": "600",
    },
  });
}
