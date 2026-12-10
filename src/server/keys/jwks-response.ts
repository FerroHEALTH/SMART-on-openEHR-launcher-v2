// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { publicJwkSet, type SigningKeys } from "./key-ring";

/** The media type of a JWK Set (RFC 7517 §8.5). */
export const JWK_SET_MEDIA_TYPE = "application/jwk-set+json";

/**
 * Seconds a client may cache the key set; a rotation keeps the previous key published for an
 * access token's lifetime, which is longer.
 */
export const JWKS_MAX_AGE_SECONDS = 300;

/**
 * Builds the key set response: the public signing keys as bare JWKs, readable from any origin.
 */
export function jwksResponse(signing: SigningKeys): Response {
  // NOTE: no specification governs the cache lifetime or CORS of the key set: our own design,
  // short enough that a verifier sees a new key within minutes of a restart.
  return new Response(JSON.stringify(publicJwkSet(signing)), {
    status: 200,
    headers: {
      "Content-Type": JWK_SET_MEDIA_TYPE,
      "Cache-Control": `public, max-age=${JWKS_MAX_AGE_SECONDS}`,
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
