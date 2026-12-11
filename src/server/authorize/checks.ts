// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url } from "jose";
import { err, ok, type Result } from "../../lib/result";
import { type Issuer, openehrRestBase } from "../discovery/issuer";
import type { InteractiveOptions } from "./client";
import type { AuthorizeErrorCode } from "./outcome";
import type { CollectedParameters } from "./parameters";

/** A refusal sent back to the client's redirect URI. */
export interface RedirectError {
  readonly error: AuthorizeErrorCode;
  readonly description: string;
}

type Values = CollectedParameters["values"];

const refuse = (error: AuthorizeErrorCode, description: string) => err({ error, description });

/**
 * Checks `response_type` and `response_mode`: `code` in the query only.
 *
 * SMART on openEHR, "Deprecated Flows", forbids the implicit and password grants, so `code` is
 * the one response type (RFC 6749 §4.1.2.1, `unsupported_response_type`).
 */
export function checkResponseType(values: Values): Result<void, RedirectError> {
  const type = values.response_type;
  if (type === undefined) {
    return refuse("invalid_request", "response_type is required; the launcher accepts code");
  }
  if (type !== "code") {
    return refuse(
      "unsupported_response_type",
      `response_type ${type} is not supported: the launcher issues an authorization code only (response_type=code); SMART on openEHR forbids the implicit grant`,
    );
  }
  // NOTE: OAuth 2.0 Multiple Response Type Encoding Practices §2.1: `query` is the default mode
  // of `code`; the launcher returns no other mode, so another value is refused (our own design).
  if (values.response_mode !== undefined && values.response_mode !== "query") {
    return refuse(
      "invalid_request",
      `response_mode ${values.response_mode} is not supported; the launcher answers in the query (response_mode=query)`,
    );
  }
  return ok(undefined);
}

/**
 * Checks `aud` (decision D9): exactly the issuer the app discovered or that issuer's
 * `org.openehr.rest` base (SMART App Launch 2.2, "Obtain authorization code": `aud` is
 * required).
 */
export function checkAudience(
  aud: string | undefined,
  issuer: Issuer,
): Result<void, RedirectError> {
  const accepted = [issuer as string, openehrRestBase(issuer)];
  const choices = `the issuer ${accepted[0]} or its org.openehr.rest base ${accepted[1]}`;
  if (aud === undefined) {
    return refuse(
      "invalid_request",
      `aud is required and must be ${choices} (the launcher does not take resource in its place)`,
    );
  }
  if (!accepted.includes(aud)) {
    return refuse("invalid_request", `aud ${aud} is refused: it must be exactly ${choices}`);
  }
  return ok(undefined);
}

// NOTE: RFC 7636 §4.2: S256 is BASE64URL(SHA256(verifier)), 32 octets, so exactly 43 characters.
const S256_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;

function isS256Challenge(challenge: string): boolean {
  if (!S256_CHALLENGE.test(challenge)) return false;
  const bytes = base64url.decode(challenge);
  return bytes.length === 32 && base64url.encode(bytes) === challenge;
}

/**
 * Checks the PKCE challenge (decision D8) and returns it, or `undefined` when a confidential
 * client under `optional-for-confidential` sends none.
 *
 * SMART App Launch 2.2, "Considerations for PKCE Support": servers "SHALL support the `S256`
 * `code_challenge_method` and SHALL NOT support the `plain` method"; RFC 7636 §4.4.1 answers a
 * missing challenge with `invalid_request`.
 */
export function checkPkce(
  values: Values,
  options: InteractiveOptions,
): Result<string | undefined, RedirectError> {
  const challenge = values.code_challenge;
  const method = values.code_challenge_method;
  if (challenge === undefined) {
    const confidential =
      options.client.mode === "registered" && options.client.auth.type !== "public";
    if (method !== undefined) {
      return refuse("invalid_request", "code_challenge_method is sent without code_challenge");
    }
    // NOTE: SMART on openEHR, "Flow Recommendations", lets a confidential client skip PKCE; the
    // launch option `optional-for-confidential` allows exactly that (D8).
    if (options.pkce === "optional-for-confidential" && confidential) return ok(undefined);
    return refuse(
      "invalid_request",
      "code_challenge is required: send a PKCE S256 challenge (SMART App Launch 2.2, Considerations for PKCE Support; RFC 7636 section 4.4.1)",
    );
  }
  if (method === undefined) {
    // NOTE: RFC 7636 §4.3: an absent method means `plain`, which SMART App Launch 2.2 forbids.
    return refuse(
      "invalid_request",
      "code_challenge_method is required and must be S256; without it the method is plain (RFC 7636 section 4.3), which the launcher does not support",
    );
  }
  if (method !== "S256") {
    return refuse(
      "invalid_request",
      `code_challenge_method ${method} is not supported; the launcher supports S256 only (SMART App Launch 2.2, Considerations for PKCE Support)`,
    );
  }
  if (!isS256Challenge(challenge)) {
    return refuse(
      "invalid_request",
      "code_challenge must be the unpadded base64url SHA-256 of the code_verifier: 43 characters (RFC 7636 section 4.2)",
    );
  }
  return ok(challenge);
}

/** The OpenID Connect parameters of a request that asks for `openid`. */
export interface OidcRequest {
  readonly none: boolean;
  readonly login: boolean;
  readonly consent: boolean;
  readonly maxAge?: number;
  readonly idTokenHint?: string;
}

/** The most characters a `nonce` may hold; no specification governs it: our own design. */
export const MAX_NONCE_LENGTH = 512;

/** Checks `nonce`, which the code carries to the `id_token` (OpenID Connect Core 1.0 §3.1.2.1). */
export function checkNonce(nonce: string | undefined): Result<string | undefined, RedirectError> {
  if (nonce !== undefined && nonce.length > MAX_NONCE_LENGTH) {
    return refuse(
      "invalid_request",
      `nonce is ${nonce.length} characters, over the limit of ${MAX_NONCE_LENGTH}`,
    );
  }
  return ok(nonce);
}

/**
 * Parses the OpenID Connect parameters `prompt`, `max_age`, `id_token_hint`, `request` and
 * `request_uri` of a request whose `scope` holds `openid` (OpenID Connect Core 1.0 §3.1.2.1, §6).
 */
export function parseOidc(values: Values): Result<OidcRequest, RedirectError> {
  // NOTE: OpenID Connect Core 1.0 §6.1, §6.2: an OP that does not support a Request Object
  // "MUST return the request_not_supported error" (and request_uri_not_supported).
  if (values.request !== undefined) {
    return refuse("request_not_supported", "request (a Request Object) is not supported");
  }
  if (values.request_uri !== undefined) {
    return refuse("request_uri_not_supported", "request_uri is not supported");
  }
  const prompt = values.prompt?.split(" ") ?? [];
  // NOTE: OpenID Connect Core 1.0 §3.1.2.1: "If this parameter contains none with any other
  // value, an error is returned"; a value it does not define is ignored, as it allows.
  if (prompt.includes("none") && prompt.length > 1) {
    return refuse("invalid_request", `prompt ${values.prompt} combines none with another value`);
  }
  let maxAge: number | undefined;
  if (values.max_age !== undefined) {
    maxAge = /^\d{1,10}$/.test(values.max_age) ? Number(values.max_age) : undefined;
    if (maxAge === undefined) {
      return refuse(
        "invalid_request",
        `max_age ${values.max_age} is not a whole number of seconds`,
      );
    }
  }
  return ok({
    none: prompt.includes("none"),
    // NOTE: OpenID Connect Core 1.0 §3.1.2.1: max_age=0 "is equivalent to prompt=login".
    login: prompt.includes("login") || prompt.includes("select_account") || maxAge === 0,
    consent: prompt.includes("consent"),
    ...(maxAge === undefined ? {} : { maxAge }),
    ...(values.id_token_hint === undefined ? {} : { idTokenHint: values.id_token_hint }),
  });
}
