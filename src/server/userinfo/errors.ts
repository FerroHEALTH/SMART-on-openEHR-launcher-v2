// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/**
 * Why the UserInfo endpoint refused a request, as a value the caller branches on.
 *
 * - `no-token`: no credential, or one of another scheme; 401 without an error code (RFC 6750 §3.1).
 * - `invalid_request`, `invalid_token`, `insufficient_scope`: the RFC 6750 §3.1 error codes;
 *   `scope` names the scope that would cover the request.
 * - `no-issuer`: the `/sim/{code}` issuer of the URL is refused, as discovery refuses it.
 * - `method`: the request is neither `GET` nor `POST` (OpenID Connect Core 1.0 §5.3).
 */
export type UserInfoFailure =
  | { readonly kind: "no-token"; readonly description: string }
  | { readonly kind: "invalid_request"; readonly description: string }
  | { readonly kind: "invalid_token"; readonly description: string }
  | { readonly kind: "insufficient_scope"; readonly description: string; readonly scope: string }
  | { readonly kind: "no-issuer"; readonly description: string }
  | { readonly kind: "method"; readonly description: string };
