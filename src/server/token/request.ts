// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../lib/result";
import { oauthError, type TokenFailure } from "./errors";

/**
 * The token request parameters the launcher reads: RFC 6749 §4.1.3 and §6, RFC 7636 §4.5,
 * RFC 7521 §4.2 and SMART App Launch 2.2, "Obtain access token" and "Refresh access token".
 */
export const TOKEN_PARAMETERS = [
  "grant_type",
  "code",
  "redirect_uri",
  "code_verifier",
  "client_id",
  "client_secret",
  "client_assertion",
  "client_assertion_type",
  "refresh_token",
  "scope",
] as const;

/** One token request parameter the launcher reads. */
export type TokenParameter = (typeof TOKEN_PARAMETERS)[number];

/** The parameters of one token request, each sent once with a value. */
export type TokenParameters = Partial<Readonly<Record<TokenParameter, string>>>;

/** The most octets a token request body may hold; no specification governs it: our own design. */
export const MAX_TOKEN_BODY_OCTETS = 16_384;

const FORM_MEDIA_TYPE = "application/x-www-form-urlencoded";

/**
 * Reads the form body of a token request (RFC 6749 §3.2, §4.1.3).
 *
 * An empty value counts as absent and an unknown parameter is ignored; a repeated one, another
 * media type or an oversized body is `invalid_request`.
 */
export async function readTokenParameters(
  request: Request,
): Promise<Result<TokenParameters, TokenFailure>> {
  const mediaType = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (mediaType !== FORM_MEDIA_TYPE) {
    // NOTE: RFC 6749 §4.1.3 and SMART App Launch 2.2, "Obtain access token": the request uses
    // the application/x-www-form-urlencoded format.
    return err(
      oauthError(
        "invalid_request",
        `the Content-Type of a token request must be ${FORM_MEDIA_TYPE} (RFC 6749 section 4.1.3)`,
      ),
    );
  }
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength > MAX_TOKEN_BODY_OCTETS) {
    return err(
      oauthError(
        "invalid_request",
        `the form body is ${body.byteLength} octets, over the limit of ${MAX_TOKEN_BODY_OCTETS}`,
      ),
    );
  }
  const search = new URLSearchParams(new TextDecoder().decode(body));
  const values: Partial<Record<TokenParameter, string>> = {};
  for (const name of TOKEN_PARAMETERS) {
    // NOTE: RFC 6749 §3.2: a parameter without a value is treated as omitted, and a parameter
    // "MUST NOT be included more than once".
    const sent = search.getAll(name).filter((value) => value !== "");
    if (sent.length > 1) {
      return err(
        oauthError("invalid_request", `${name} is sent more than once (RFC 6749 section 3.2)`),
      );
    }
    if (sent[0] !== undefined) values[name] = sent[0];
  }
  return ok(values);
}
