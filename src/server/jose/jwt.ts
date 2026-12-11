// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { decodeJwt, type JWTHeaderParameters, type JWTPayload, jwtVerify, SignJWT } from "jose";
import type { Clock } from "../clock";
import { type SigningKeys, verificationKeys } from "../keys/key-ring";
import { SIGNING_ALG } from "../keys/signing-key";
import { ArtefactError, toArtefactError } from "./artefact-error";

/**
 * The `typ` of each signed artefact: `at+jwt` for an access token (RFC 9068 §2.1), `JWT` for an
 * `id_token` (OpenID Connect Core 1.0 §2 leaves it to RFC 7519 §5.1).
 */
export type SignedTyp = "at+jwt" | "JWT";

/** Claims a caller supplies; `iat` and `exp` come from the clock, never from the caller. */
export type SignedClaims = JWTPayload & { readonly iat?: never; readonly exp?: never };

/** What {@link signJwt} signs. */
export interface SignJwtInput {
  readonly typ: SignedTyp;
  readonly claims: SignedClaims;
  /** Seconds from now until `exp`; a positive whole number. */
  readonly lifetimeSeconds: number;
}

/** What {@link verifyJwt} expects of a token beyond its signature and expiry. */
export interface VerifyJwtExpectations {
  readonly typ: SignedTyp;
  readonly issuer?: string;
  readonly audience?: string;
  /**
   * Accepts a token past its `exp`, checking expiry at its own `iat`: an `id_token_hint`
   * describes a past session (OpenID Connect Core 1.0 §3.1.2.1).
   */
  readonly acceptExpired?: boolean;
}

/** A verified token: its protected header and its claims, still to be parsed by the caller. */
export interface VerifiedJwt {
  readonly header: JWTHeaderParameters;
  readonly payload: JWTPayload;
}

/**
 * Signs a JWT with the current signing key, RS256, its `kid` and the given `typ`, with `iat`
 * and `exp` from the clock in whole seconds (RFC 7519 §2, §4.1.4, §4.1.6).
 *
 * @throws RangeError when `lifetimeSeconds` is not a positive whole number.
 */
export async function signJwt(
  signing: SigningKeys,
  input: SignJwtInput,
  clock: Clock,
): Promise<string> {
  assertLifetime(input.lifetimeSeconds);
  const iat = clock.now();
  const key = signing.current;
  return new SignJWT(input.claims)
    .setProtectedHeader({ alg: SIGNING_ALG, kid: key.kid, typ: input.typ })
    .setIssuedAt(iat)
    .setExpirationTime(iat + input.lifetimeSeconds)
    .sign(key.privateKey);
}

/**
 * Verifies a JWT the launcher signed: RS256 only, a `kid` of a published key, the expected
 * `typ`, `iat` and `exp` present, and not expired at the clock's time.
 *
 * @throws {@link ArtefactError} when the token is refused; its `kind` says why.
 */
export async function verifyJwt(
  signing: SigningKeys,
  token: string,
  expect: VerifyJwtExpectations,
  clock: Clock,
): Promise<VerifiedJwt> {
  const what = expect.typ === "at+jwt" ? "the access token" : "the token";
  const keys = verificationKeys(signing);
  try {
    const now = clock.now();
    const at = expect.acceptExpired === true ? Math.min(now, issuedAt(token)) : now;
    // NOTE: RFC 8725 §3.1 and §3.11: the algorithm is pinned to RS256 and the typ is checked,
    // so neither `none`, an HMAC token keyed with the public key, nor an id_token passes.
    const { protectedHeader, payload } = await jwtVerify(
      token,
      (header) => {
        const key = keys.find((candidate) => candidate.kid === header.kid);
        if (key === undefined) {
          throw new ArtefactError("unknown-key", `${what} names a kid the key set does not hold`);
        }
        return key.publicKey;
      },
      {
        algorithms: [SIGNING_ALG],
        typ: expect.typ,
        currentDate: new Date(at * 1000),
        requiredClaims: ["iat", "exp"],
        ...(expect.issuer === undefined ? {} : { issuer: expect.issuer }),
        ...(expect.audience === undefined ? {} : { audience: expect.audience }),
      },
    );
    return { header: protectedHeader, payload };
  } catch (error) {
    throw toArtefactError(error, what);
  }
}

function issuedAt(token: string): number {
  const { iat } = decodeJwt(token);
  if (typeof iat !== "number") {
    throw new ArtefactError("claim", "the token has a missing `iat` claim");
  }
  return iat;
}

/**
 * Refuses a lifetime that is not a positive whole number of seconds.
 *
 * @throws RangeError when it is not.
 */
export function assertLifetime(seconds: number): void {
  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new RangeError(`a lifetime is a positive whole number of seconds, got ${seconds}`);
  }
}
