// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url } from "jose";
import { err, ok, type Result } from "../../lib/result";
import { oauthError, type TokenFailure } from "./errors";

// RFC 7636 §4.1: code-verifier = 43*128unreserved.
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;

/**
 * Checks the `code_verifier` of a token request against the `code_challenge` the code carries
 * (RFC 7636 §4.6, S256 only).
 *
 * A code issued without a challenge refuses a verifier (RFC 9700 §4.8.2); a code issued with one
 * requires it.
 */
export async function verifyPkce(
  challenge: string | undefined,
  verifier: string | undefined,
): Promise<Result<void, TokenFailure>> {
  if (challenge === undefined) {
    return verifier === undefined
      ? ok(undefined)
      : err(
          oauthError(
            "invalid_grant",
            "code_verifier is sent, but the authorization request sent no code_challenge (RFC 9700 section 4.8.2)",
          ),
        );
  }
  if (verifier === undefined) {
    return err(
      oauthError(
        "invalid_request",
        "code_verifier is required: the authorization request sent a code_challenge (RFC 7636 section 4.5)",
      ),
    );
  }
  if (!VERIFIER.test(verifier)) {
    return err(
      oauthError(
        "invalid_request",
        "code_verifier must be 43 to 128 characters of A-Z, a-z, 0-9, -, ., _ and ~ (RFC 7636 section 4.1)",
      ),
    );
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  if (base64url.encode(new Uint8Array(digest)) !== challenge) {
    return err(
      oauthError(
        "invalid_grant",
        "code_verifier does not match code_challenge (RFC 7636 section 4.6)",
      ),
    );
  }
  return ok(undefined);
}
