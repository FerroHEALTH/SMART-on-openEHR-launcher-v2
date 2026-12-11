// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { simulatedDescription } from "../launch/simulated";

/** The `error` codes of the token endpoint (RFC 6749 §5.2). */
export type TokenErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "unauthorized_client"
  | "unsupported_grant_type"
  | "invalid_scope";

/**
 * Why the token endpoint refused a request, as a value the caller branches on.
 *
 * - `oauth`: an RFC 6749 §5.2 error; `basicChallenge` is set when the client tried HTTP Basic,
 *   which makes the answer a 401 with a `Basic` challenge.
 * - `no-issuer`: the `/sim/{code}` issuer of the URL is refused, as discovery refuses it.
 * - `method`: the request is not a `POST` (RFC 6749 §3.2).
 */
export type TokenFailure =
  | {
      readonly kind: "oauth";
      readonly error: TokenErrorCode;
      readonly description: string;
      readonly basicChallenge: boolean;
      /** Set when the launch options asked for this failure (`token-invalid-client`). */
      readonly simulated?: true;
    }
  | { readonly kind: "no-issuer"; readonly description: string }
  | { readonly kind: "method"; readonly description: string };

/** Returns an RFC 6749 §5.2 failure without an HTTP Basic challenge. */
export function oauthError(error: TokenErrorCode, description: string): TokenFailure {
  return { kind: "oauth", error, description, basicChallenge: false };
}

/** Returns an `invalid_client` failure answered with 401 and a `Basic` challenge. */
export function basicClientError(description: string): TokenFailure {
  return { kind: "oauth", error: "invalid_client", description, basicChallenge: true };
}

/**
 * Returns the `invalid_client` failure a launch that simulates `token-invalid-client` asks for,
 * answered as a real one would be: 401 with a `Basic` challenge when the client sent HTTP Basic,
 * otherwise 400 (RFC 6749 §5.2).
 */
export function simulatedInvalidClient(usedBasic: boolean): TokenFailure {
  const description = simulatedDescription(
    "token-invalid-client",
    "client authentication failed (RFC 6749 section 5.2)",
  );
  return {
    kind: "oauth",
    error: "invalid_client",
    description,
    basicChallenge: usedBasic,
    simulated: true,
  };
}
