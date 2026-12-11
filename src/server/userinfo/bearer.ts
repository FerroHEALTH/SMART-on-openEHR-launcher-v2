// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { err, ok, type Result } from "../../lib/result";
import type { UserInfoFailure } from "./errors";

/** The most octets of a form body the endpoint reads; no specification governs it: our own design. */
export const MAX_USERINFO_BODY_OCTETS = 16_384;

const FORM_MEDIA_TYPE = "application/x-www-form-urlencoded";

// NOTE: RFC 6750 §2.1: credentials = "Bearer" 1*SP b64token. RFC 9110 §11.1: the auth-scheme is
// case-insensitive, so "bearer" is the same scheme.
const BEARER = /^bearer +([A-Za-z0-9\-._~+/]+=*)$/i;
const SCHEME = /^([!#$%&'*+\-.^_`|~0-9A-Za-z]+)(?: |$)/;

const ACCESS_TOKEN_PARAMETER =
  "the access_token parameter is not accepted: send the token in the Authorization header as Bearer (RFC 6750 section 2.1)";

async function formHasAccessToken(request: Request): Promise<Result<boolean, UserInfoFailure>> {
  const mediaType = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (request.method !== "POST" || mediaType !== FORM_MEDIA_TYPE) return ok(false);
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength > MAX_USERINFO_BODY_OCTETS) {
    return err({
      kind: "invalid_request",
      description: `the form body is ${body.byteLength} octets, over the limit of ${MAX_USERINFO_BODY_OCTETS}`,
    });
  }
  return ok(new URLSearchParams(new TextDecoder().decode(body)).has("access_token"));
}

/** Why a request carries no usable bearer token (RFC 6750 §3.1). */
export type BearerFailure =
  | { readonly kind: "no-token"; readonly description: string }
  | { readonly kind: "invalid_request"; readonly description: string };

/**
 * Reads a bearer token from an `Authorization` header value, given whether the request also
 * carries an `access_token` in its query or form body.
 *
 * No credential, or a scheme other than `Bearer`, is `no-token`, answered without an error code
 * (RFC 6750 §3.1). A malformed `Bearer` header, or an `access_token` parameter, is
 * `invalid_request`: the launcher supports only the header, which RFC 6750 §2.2 and §2.3 allow.
 */
export function bearerFromHeader(
  header: string | null,
  inParameter: boolean,
): Result<string, BearerFailure> {
  if (inParameter) {
    // NOTE: RFC 6750 §3.1, invalid_request: "includes an unsupported parameter ... uses more than
    // one method for including an access token".
    return err({
      kind: "invalid_request",
      description:
        header === null
          ? ACCESS_TOKEN_PARAMETER
          : "the access token is sent in more than one way: send it in the Authorization header only (RFC 6750 section 2)",
    });
  }
  if (header === null) {
    return err({ kind: "no-token", description: "the request carries no access token" });
  }
  const scheme = SCHEME.exec(header)?.[1];
  if (scheme === undefined || scheme.toLowerCase() !== "bearer") {
    return err({
      kind: "no-token",
      description: "the Authorization header does not use the Bearer scheme",
    });
  }
  const token = BEARER.exec(header)?.[1];
  if (token === undefined) {
    return err({
      kind: "invalid_request",
      description:
        "the Authorization header is not `Bearer <token>` with one token of the b64token characters (RFC 6750 section 2.1)",
    });
  }
  return ok(token);
}

/**
 * Reads the bearer token of a UserInfo request from its `Authorization` header (RFC 6750 §2.1;
 * OpenID Connect Core 1.0 §5.3.1), as {@link bearerFromHeader} does.
 */
export async function readBearerToken(request: Request): Promise<Result<string, UserInfoFailure>> {
  const inQuery = new URL(request.url).searchParams.has("access_token");
  const inBody = await formHasAccessToken(request);
  if (!inBody.ok) return inBody;
  return bearerFromHeader(request.headers.get("authorization"), inQuery || inBody.value);
}
