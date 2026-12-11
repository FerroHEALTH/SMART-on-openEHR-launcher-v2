// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createLocalJWKSet, decodeJwt, decodeProtectedHeader, errors, jwtVerify } from "jose";
import { z } from "zod";
import { err, ok, type Result } from "../result";
import { messageOf } from "./problems";

/** A JWT split into its header and claims, for display only. */
export interface DecodedToken {
  readonly header: Readonly<Record<string, unknown>>;
  readonly claims: Readonly<Record<string, unknown>>;
}

/** Decodes a compact JWS without checking it, or says why it is not one. */
export function decodeToken(token: string): Result<DecodedToken, string> {
  try {
    return ok({ header: { ...decodeProtectedHeader(token) }, claims: { ...decodeJwt(token) } });
  } catch (thrown) {
    return err(`The token is not a JWT: ${messageOf(thrown)}`);
  }
}

/** What checking a token's signature and claims found. */
export type TokenCheck =
  | { readonly kind: "valid"; readonly expiresAt: number | undefined }
  | { readonly kind: "expired"; readonly message: string }
  | { readonly kind: "invalid"; readonly message: string };

/** What a token is checked against: the issuer's key set and the expected `typ` and `aud`. */
export interface TokenExpectation {
  readonly keySet: unknown;
  readonly issuer: string;
  readonly typ?: string;
  readonly audience?: string;
}

const keySetSchema = z.object({ keys: z.array(z.looseObject({ kty: z.string() })) });

/**
 * Checks a token's signature against the issuer's JWK Set and its `iss`, `exp`, `typ` and `aud`
 * (RFC 7519 §7.2; RFC 9068 §4 for an access token), with no clock skew.
 */
export async function checkToken(token: string, expected: TokenExpectation): Promise<TokenCheck> {
  const keySet = keySetSchema.safeParse(expected.keySet);
  if (!keySet.success)
    return { kind: "invalid", message: "The issuer's key set has no keys array" };
  try {
    const { payload } = await jwtVerify(token, createLocalJWKSet(keySet.data), {
      issuer: expected.issuer,
      ...(expected.typ === undefined ? {} : { typ: expected.typ }),
      ...(expected.audience === undefined ? {} : { audience: expected.audience }),
    });
    return { kind: "valid", expiresAt: payload.exp };
  } catch (thrown) {
    if (thrown instanceof errors.JWTExpired) {
      return { kind: "expired", message: `The token has expired: ${thrown.message}` };
    }
    return { kind: "invalid", message: messageOf(thrown) };
  }
}

/** Reads the issuer's JWK Set from `jwks_uri`. */
export async function readKeySet(
  url: string,
  fetchImpl: typeof fetch,
): Promise<Result<unknown, string>> {
  try {
    const response = await fetchImpl(url, { headers: { Accept: "application/json" } });
    if (response.status !== 200) return err(`The key set at ${url} answered ${response.status}`);
    return ok(await response.json());
  } catch (thrown) {
    return err(`The key set at ${url} could not be read: ${messageOf(thrown)}`);
  }
}
