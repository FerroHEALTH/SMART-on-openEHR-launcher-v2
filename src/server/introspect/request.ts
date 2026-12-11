// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { err, ok, type Result } from "../../lib/result";
import { type PresentedClient, readPresentedClient } from "../token/client-auth";
import { type IntrospectFailure, invalidRequest } from "./errors";

/**
 * The introspection request parameters the launcher reads: `token` and `token_type_hint` (RFC
 * 7662 §2.1) and the client authentication parameters of RFC 6749 §2.3 and RFC 7523 §2.2.
 */
export const INTROSPECT_PARAMETERS = [
  "token",
  "token_type_hint",
  "client_id",
  "client_secret",
  "client_assertion",
  "client_assertion_type",
] as const;

/** One introspection request parameter the launcher reads. */
export type IntrospectParameter = (typeof INTROSPECT_PARAMETERS)[number];

/** The parameters of one introspection request, each sent once with a value. */
export type IntrospectParameters = Partial<Readonly<Record<IntrospectParameter, string>>>;

/** The most octets a request body may hold; no specification governs it: our own design. */
export const MAX_INTROSPECT_BODY_OCTETS = 16_384;

const FORM_MEDIA_TYPE = "application/x-www-form-urlencoded";

/**
 * Reads the form body of an introspection request (RFC 7662 §2.1).
 *
 * An empty value counts as absent and an unknown parameter is ignored; a repeated one, another
 * media type or an oversized body is `invalid_request`.
 */
export async function readIntrospectParameters(
  request: Request,
): Promise<Result<IntrospectParameters, IntrospectFailure>> {
  const mediaType = (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase();
  if (mediaType !== FORM_MEDIA_TYPE) {
    // NOTE: RFC 7662 §2.1: the parameters are sent as application/x-www-form-urlencoded data.
    return err(
      invalidRequest(
        `the Content-Type of an introspection request must be ${FORM_MEDIA_TYPE} (RFC 7662 section 2.1)`,
      ),
    );
  }
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength > MAX_INTROSPECT_BODY_OCTETS) {
    return err(
      invalidRequest(
        `the form body is ${body.byteLength} octets, over the limit of ${MAX_INTROSPECT_BODY_OCTETS}`,
      ),
    );
  }
  const search = new URLSearchParams(new TextDecoder().decode(body));
  const values: Partial<Record<IntrospectParameter, string>> = {};
  for (const name of INTROSPECT_PARAMETERS) {
    // NOTE: RFC 6749 §3.2, which RFC 7662 §2.1 builds on: an empty parameter is omitted, and a
    // parameter "MUST NOT be included more than once".
    const sent = search.getAll(name).filter((value) => value !== "");
    if (sent.length > 1) {
      return err(invalidRequest(`${name} is sent more than once (RFC 6749 section 3.2)`));
    }
    if (sent[0] !== undefined) values[name] = sent[0];
  }
  return ok(values);
}

/** Who calls the endpoint: a bearer access token, or a client credential (RFC 7662 §2.1). */
export type IntrospectCaller =
  | { readonly kind: "bearer"; readonly token: string }
  | { readonly kind: "client"; readonly presented: PresentedClient };

// NOTE: RFC 6750 §2.1: credentials = "Bearer" 1*SP b64token; RFC 9110 §11.1: the scheme is
// case-insensitive.
const BEARER = /^bearer +([A-Za-z0-9\-._~+/]+=*)$/i;
const SCHEME = /^([!#$%&'*+\-.^_`|~0-9A-Za-z]+)(?: |$)/;

/**
 * Reads how the caller authorizes itself: `Authorization: Bearer` with an access token, or a
 * client credential as the token endpoint reads it (HTTP Basic, `client_secret`, a client
 * assertion, or none).
 *
 * A bearer token next to a client credential is `invalid_request` (RFC 6749 §2.3: one method per
 * request). A scheme other than `Basic` or `Bearer` is `invalid_client`.
 */
export function readCaller(
  headers: Headers,
  parameters: IntrospectParameters,
): Result<IntrospectCaller, IntrospectFailure> {
  const authorization = headers.get("authorization");
  const scheme = authorization === null ? undefined : SCHEME.exec(authorization)?.[1];
  if (authorization !== null && scheme?.toLowerCase() === "bearer") {
    const other = [
      parameters.client_secret === undefined ? undefined : "client_secret",
      parameters.client_assertion === undefined && parameters.client_assertion_type === undefined
        ? undefined
        : "client_assertion",
    ].filter((method) => method !== undefined);
    if (other.length > 0) {
      return err(
        invalidRequest(
          `the request authorizes with a Bearer token and ${other.join(" and ")}; use one method (RFC 6749 section 2.3)`,
        ),
      );
    }
    const token = BEARER.exec(authorization)?.[1];
    if (token === undefined) {
      return err({
        kind: "invalid_request",
        description:
          "the Authorization header is not `Bearer <token>` with one token of the b64token characters (RFC 6750 section 2.1)",
        bearer: true,
      });
    }
    return ok({ kind: "bearer", token });
  }
  if (authorization !== null && scheme?.toLowerCase() !== "basic") {
    return err({
      kind: "invalid_client",
      description: `the Authorization header uses the ${scheme ?? "unreadable"} scheme; send Bearer with an access token or Basic with client credentials`,
      challenge: "Bearer",
    });
  }
  const presented = readPresentedClient(headers, parameters);
  if (!presented.ok) {
    const failure = presented.error;
    if (failure.kind === "oauth" && failure.error === "invalid_request") {
      return err(invalidRequest(failure.description));
    }
    return err({
      kind: "invalid_client",
      description: failure.description,
      challenge: failure.kind === "oauth" && failure.basicChallenge ? "Basic" : "Bearer",
    });
  }
  return ok({ kind: "client", presented: presented.value });
}
