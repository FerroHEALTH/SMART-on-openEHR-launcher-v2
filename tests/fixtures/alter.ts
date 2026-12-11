// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url } from "jose";

/**
 * Returns a JWS or JWE compact serialization with one bit of one part flipped.
 *
 * The bit is flipped in the decoded bytes, so the result always differs from the input. A text
 * edit such as replacing the last two characters with `AA` leaves a random tag unchanged once in
 * about 256 runs, which made a refusal test pass the unaltered artefact (#118).
 *
 * @param part - the index of the dot-separated part (JWE: 2 the IV, 3 the ciphertext, 4 the tag).
 * @throws RangeError when the part is missing or empty.
 */
export function alterPart(compact: string, part: number): string {
  const parts = compact.split(".");
  const bytes = base64url.decode(parts[part] ?? "");
  if (bytes.length === 0) {
    throw new RangeError(`part ${part} of the compact serialization is missing or empty`);
  }
  bytes[0] = (bytes[0] ?? 0) ^ 1;
  parts[part] = base64url.encode(bytes);
  return parts.join(".");
}
