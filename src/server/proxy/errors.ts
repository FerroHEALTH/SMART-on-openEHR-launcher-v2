// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { DeclaredMethod } from "../http/method-policy";

/**
 * Why the proxy answered a request itself, as a value the caller branches on.
 *
 * - `no-token`: no credential, or one of another scheme; 401 without an error code (RFC 6750
 *   §3.1).
 * - `invalid_request`, `invalid_token`, `insufficient_scope`: the RFC 6750 §3.1 error codes;
 *   `scope`, when present, names the narrowest scope that would cover the request.
 * - `not-found`: the path is outside ITS-REST 1.1.0, or the issuer of the URL is refused.
 * - `method`: the resource does not support the method (RFC 9110 §15.5.6, §15.6.2).
 * - `too-large`: the request body is over the limit (RFC 9110 §15.5.14).
 * - `bad-gateway`, `gateway-timeout`: the CDR failed (RFC 9110 §15.6.3, §15.6.5).
 * - `too-many-requests`: the token is over its per-minute calls to a remote CDR (SSRF R15).
 * - `busy`: the launcher holds its most connections to remote CDRs (RFC 9110 §15.6.4).
 */
export type ProxyFailure =
  | { readonly kind: "no-token"; readonly description: string }
  | { readonly kind: "invalid_request"; readonly description: string }
  | { readonly kind: "invalid_token"; readonly description: string }
  | {
      readonly kind: "insufficient_scope";
      readonly description: string;
      readonly scope: string | undefined;
    }
  | { readonly kind: "not-found"; readonly description: string }
  | { readonly kind: "method"; readonly allowed: readonly DeclaredMethod[] }
  | { readonly kind: "too-large"; readonly description: string }
  | { readonly kind: "bad-gateway"; readonly description: string }
  | { readonly kind: "gateway-timeout"; readonly description: string }
  | { readonly kind: "busy"; readonly description: string }
  | {
      readonly kind: "too-many-requests";
      readonly description: string;
      readonly retryAfterSeconds: number;
    };

/** A refusal of the access token itself: 401 `invalid_token` (RFC 6750 §3.1). */
export type InvalidTokenFailure = Extract<ProxyFailure, { kind: "invalid_token" }>;

/** Builds an `insufficient_scope` failure. */
export function insufficientScope(description: string, scope?: string): ProxyFailure {
  return { kind: "insufficient_scope", description, scope };
}
