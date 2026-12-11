// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { EncryptJWT, type JWTPayload, jwtDecrypt } from "jose";
import type { Clock } from "../clock";
import { openingKeys, type SealingKeys } from "../keys/key-ring";
import { ArtefactError, toArtefactError } from "./artefact-error";
import { assertLifetime } from "./jwt";

/**
 * The `typ` of each sealed artefact, one per kind, so one kind never opens as another
 * (RFC 8725 §3.11).
 */
export type SealedTyp =
  | "sim+jwe"
  | "launch+jwe"
  | "code+jwe"
  | "refresh+jwe"
  | "session+jwe"
  | "step+jwe"
  | "cdr+jwe"
  | "cdr-credential+jwe"
  | "cdr-token+jwe";

/** Claims a caller seals; `iat` and `exp` come from the clock, never from the caller. */
export type SealedClaims = JWTPayload & { readonly iat?: never; readonly exp?: never };

/** What {@link seal} seals. */
export interface SealInput {
  readonly typ: SealedTyp;
  readonly claims: SealedClaims;
  /** Seconds from now until `exp`; a positive whole number. */
  readonly lifetimeSeconds: number;
}

const KEY_MANAGEMENT = "dir";
const CONTENT_ENCRYPTION = "A256GCM";

/**
 * Seals claims as a compact JWE with the current sealing key: `alg` `dir`, `enc` `A256GCM`
 * (RFC 7518 §4.5, §5.3), the key's `kid` and the given `typ`, with `iat` and `exp` from the
 * clock.
 *
 * @throws RangeError when `lifetimeSeconds` is not a positive whole number.
 */
export async function seal(sealing: SealingKeys, input: SealInput, clock: Clock): Promise<string> {
  assertLifetime(input.lifetimeSeconds);
  const iat = clock.now();
  const key = sealing.current;
  return new EncryptJWT(input.claims)
    .setProtectedHeader({
      alg: KEY_MANAGEMENT,
      enc: CONTENT_ENCRYPTION,
      kid: key.kid,
      typ: input.typ,
    })
    .setIssuedAt(iat)
    .setExpirationTime(iat + input.lifetimeSeconds)
    .encrypt(key.secret);
}

/**
 * Opens a sealed artefact: `dir` with `A256GCM` only, a `kid` of the current or the previous
 * sealing key, the expected `typ`, no compression, and not expired at the clock's time.
 *
 * @returns The claims, still to be parsed by the caller's schema.
 * @throws {@link ArtefactError} when the artefact is refused; its `kind` says why.
 */
export async function unseal(
  sealing: SealingKeys,
  token: string,
  typ: SealedTyp,
  clock: Clock,
): Promise<JWTPayload> {
  const what = `the ${typ} artefact`;
  const keys = openingKeys(sealing);
  // NOTE: RFC 7516 §5.2: the tag covers the protected header (as AAD) and the claims, so what opens
  // was written by the launcher's `JSON.stringify`, which cannot repeat a member (RFC 8259 §4).
  try {
    const { payload } = await jwtDecrypt(
      token,
      (header) => {
        const key = keys.find((candidate) => candidate.kid === header.kid);
        if (key === undefined) {
          throw new ArtefactError("unknown-key", `${what} names a kid the launcher does not hold`);
        }
        return key.secret;
      },
      {
        keyManagementAlgorithms: [KEY_MANAGEMENT],
        contentEncryptionAlgorithms: [CONTENT_ENCRYPTION],
        maxDecompressedLength: 0,
        typ,
        currentDate: new Date(clock.now() * 1000),
        requiredClaims: ["iat", "exp"],
      },
    );
    return payload;
  } catch (error) {
    throw toArtefactError(error, what);
  }
}
