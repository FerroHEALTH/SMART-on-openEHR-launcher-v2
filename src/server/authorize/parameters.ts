// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../lib/result";
import { type AuthorizeOutcome, page } from "./outcome";

/**
 * The authorize request parameters the launcher reads: RFC 6749 §4.1.1, SMART App Launch 2.2
 * ("Obtain authorization code"), RFC 7636 §4.3 and OpenID Connect Core 1.0 §3.1.2.1 and §6.
 */
export const AUTHORIZE_PARAMETERS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "scope",
  "state",
  "aud",
  "launch",
  "code_challenge",
  "code_challenge_method",
  "nonce",
  "prompt",
  "max_age",
  "id_token_hint",
  "response_mode",
  "request",
  "request_uri",
] as const;

/** One authorize parameter the launcher reads. */
export type AuthorizeParameter = (typeof AUTHORIZE_PARAMETERS)[number];

/** The parameters of one request, each sent once with a value. */
export interface CollectedParameters {
  readonly values: Partial<Readonly<Record<AuthorizeParameter, string>>>;
  /** The parameters sent more than once, in the order of {@link AUTHORIZE_PARAMETERS}. */
  readonly repeated: readonly AuthorizeParameter[];
}

/** The most octets a `POST` body may hold; no specification governs it: our own design. */
export const MAX_FORM_BODY_OCTETS = 16_384;

const FORM_MEDIA_TYPE = "application/x-www-form-urlencoded";

/**
 * Reads the parameters of an authorize request: the query of a `GET`, the form body of a
 * `POST` (SMART App Launch 2.2, "Obtain authorization code": servers "SHALL support the use of
 * the HTTP GET and POST methods").
 */
export async function readParameters(
  request: Request,
): Promise<Result<URLSearchParams, AuthorizeOutcome>> {
  if (request.method !== "POST") {
    return ok(new URL(request.url).searchParams);
  }
  const mediaType = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (mediaType !== FORM_MEDIA_TYPE) {
    // NOTE: OpenID Connect Core 1.0 §3.1.2.1 (adopted by SMART App Launch 2.2): a POST is "Form
    // Serialization and the application/x-www-form-urlencoded content type".
    return err(
      page(415, "media-type", `a POST to the authorize endpoint must be ${FORM_MEDIA_TYPE}`),
    );
  }
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength > MAX_FORM_BODY_OCTETS) {
    return err(
      page(
        413,
        "body-size",
        `the form body is ${body.byteLength} octets, over the limit of ${MAX_FORM_BODY_OCTETS}`,
      ),
    );
  }
  return ok(new URLSearchParams(new TextDecoder().decode(body)));
}

/**
 * Collects the parameters the launcher reads; every other parameter is ignored and an empty
 * value counts as absent (RFC 6749 §3.1).
 */
export function collectParameters(search: URLSearchParams): CollectedParameters {
  const values: Partial<Record<AuthorizeParameter, string>> = {};
  const repeated: AuthorizeParameter[] = [];
  for (const name of AUTHORIZE_PARAMETERS) {
    const sent = search.getAll(name).filter((value) => value !== "");
    if (sent.length > 1) repeated.push(name);
    else if (sent[0] !== undefined) values[name] = sent[0];
  }
  return { values, repeated };
}
