// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/**
 * Why the introspection endpoint refused a request, as a value the caller branches on (RFC 7662
 * §2.3). A properly authorized request about an inactive token is no failure: it answers
 * `{"active": false}`.
 *
 * - `invalid_request`: a malformed request (RFC 6749 §5.2); `bearer` is set when the malformed
 *   part is the `Bearer` credential, which adds the RFC 6750 §3 challenge.
 * - `invalid_client`: the caller's client credential failed, or it sent none (RFC 6749 §5.2);
 *   `challenge` names the scheme of the 401 challenge.
 * - `invalid_token`: the bearer access token that authorizes the call is not active (RFC 6750 §3.1).
 * - `no-issuer`: the `/sim/{code}` issuer of the URL is refused, as discovery refuses it.
 * - `method`: the request is not a `POST` (RFC 7662 §2.1).
 */
export type IntrospectFailure =
  | { readonly kind: "invalid_request"; readonly description: string; readonly bearer: boolean }
  | {
      readonly kind: "invalid_client";
      readonly description: string;
      readonly challenge: "Basic" | "Bearer";
    }
  | { readonly kind: "invalid_token"; readonly description: string }
  | { readonly kind: "no-issuer"; readonly description: string }
  | { readonly kind: "method"; readonly description: string };

/** Returns an `invalid_request` failure about the form, without a bearer challenge. */
export function invalidRequest(description: string): IntrospectFailure {
  return { kind: "invalid_request", description, bearer: false };
}
