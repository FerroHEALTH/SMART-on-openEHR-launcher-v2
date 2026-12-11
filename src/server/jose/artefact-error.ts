// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { errors } from "jose";

/**
 * Why a signed or sealed artefact was refused.
 *
 * - `malformed`: not a compact JWS or JWE, or its header or payload does not parse.
 * - `unknown-key`: its `kid` names no key the launcher holds.
 * - `algorithm`: its `alg` or `enc` is not the one the launcher uses (RFC 8725 §3.1).
 * - `altered`: the signature or the authentication tag does not match.
 * - `wrong-typ`: its `typ` header is not the expected one (RFC 8725 §3.11).
 * - `expired`: the clock is at or past its `exp` (RFC 7519 §4.1.4).
 * - `claim`: a required claim is missing or does not match (`iss`, `aud`, `iat`, `exp`).
 */
export type ArtefactErrorKind =
  | "malformed"
  | "unknown-key"
  | "algorithm"
  | "altered"
  | "wrong-typ"
  | "expired"
  | "claim";

/**
 * A refused artefact. It is never repaired; the caller maps the `kind` to the error the
 * specification names for its endpoint.
 */
export class ArtefactError extends Error {
  override readonly name = "ArtefactError";

  readonly kind: ArtefactErrorKind;

  constructor(kind: ArtefactErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.kind = kind;
  }
}

/**
 * Maps an error thrown while verifying or decrypting to an {@link ArtefactError}, keeping it as
 * the `cause`; an error that is neither an `ArtefactError` nor a jose error is rethrown.
 */
export function toArtefactError(error: unknown, what: string): ArtefactError {
  if (error instanceof ArtefactError) {
    return error;
  }
  if (error instanceof errors.JWTExpired) {
    return new ArtefactError("expired", `${what} has expired`, { cause: error });
  }
  if (error instanceof errors.JWTClaimValidationFailed) {
    return error.claim === "typ"
      ? new ArtefactError("wrong-typ", `${what} has the wrong typ header`, { cause: error })
      : new ArtefactError("claim", `${what} has a ${error.reason} \`${error.claim}\` claim`, {
          cause: error,
        });
  }
  if (error instanceof errors.JOSEAlgNotAllowed) {
    return new ArtefactError(
      "algorithm",
      `${what} uses an algorithm the launcher does not accept`,
      {
        cause: error,
      },
    );
  }
  if (
    error instanceof errors.JWSSignatureVerificationFailed ||
    error instanceof errors.JWEDecryptionFailed
  ) {
    return new ArtefactError(
      "altered",
      `${what} does not verify: it was altered or not issued here`,
      {
        cause: error,
      },
    );
  }
  if (error instanceof errors.JOSEError) {
    return new ArtefactError("malformed", `${what} is malformed`, { cause: error });
  }
  throw error;
}
