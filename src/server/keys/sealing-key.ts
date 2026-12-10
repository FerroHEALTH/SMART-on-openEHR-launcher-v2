// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url, calculateJwkThumbprint } from "jose";
import { z } from "zod";
import { KeyConfigError } from "./key-config-error";

/** The length of the sealing key: 256 bits, as `A256GCM` with `dir` needs (RFC 7518 §4.5, §5.3). */
export const SEALING_KEY_BYTES = 32;

/** A 256-bit symmetric key that seals the launcher's own JWE artefacts, named by its `kid`. */
export interface SealingKey {
  readonly kid: string;
  readonly secret: Uint8Array;
}

// 32 bytes are 43 base64url characters without padding (RFC 4648 §5).
const sealingKeyText = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/**
 * Parses the text of a sealing key file: 32 bytes in unpadded base64url.
 *
 * Whitespace around the value (a trailing newline) is ignored; anything else is refused.
 *
 * @param source - The variable that named the file, for the error message.
 * @throws {@link KeyConfigError} `malformed-sealing-key` when the text is not 32 bytes in
 *   base64url.
 */
export async function importSealingKey(text: string, source: string): Promise<SealingKey> {
  // NOTE: no specification governs the key file format: our own design, a trimmed base64url line.
  const parsed = sealingKeyText.safeParse(text.trim());
  const secret = parsed.success ? base64url.decode(parsed.data) : undefined;
  if (!parsed.success || secret === undefined || secret.length !== SEALING_KEY_BYTES) {
    throw new KeyConfigError(
      "malformed-sealing-key",
      `${source} must hold ${SEALING_KEY_BYTES} random bytes as one line of unpadded base64url (43 characters)`,
    );
  }
  // NOTE: RFC 7638 §3.2 lists `k` and `kty` for an `oct` key; the SHA-256 thumbprint names the
  // key without revealing it, so a JWE header can carry it.
  const kid = await calculateJwkThumbprint({ kty: "oct", k: base64url.encode(secret) }, "sha256");
  return { kid, secret };
}
