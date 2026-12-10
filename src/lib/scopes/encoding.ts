// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../result";

/** Why an id segment of a scope token is not in the canonical percent-encoded form. */
export type IdEncodingProblem =
  | { readonly kind: "bad-percent-encoding"; readonly at: number }
  | { readonly kind: "lowercase-hex"; readonly at: number }
  | { readonly kind: "non-canonical-encoding"; readonly at: number; readonly character: string }
  | { readonly kind: "raw-reserved"; readonly at: number; readonly character: "*" | "?" }
  | { readonly kind: "not-utf8" };

const HEX = "0123456789ABCDEF";

// NOTE: RFC 6749 §3.3 admits only %x21 / %x23-5B / %x5D-7E in a scope token, so these octets are
// encoded, plus `*` and `?` which the pattern and suffix syntax reserve; our own design (S1).
function mustEncode(byte: number): boolean {
  return (
    byte <= 0x20 ||
    byte === 0x22 ||
    byte === 0x25 ||
    byte === 0x2a ||
    byte === 0x3f ||
    byte === 0x5c ||
    byte >= 0x7f
  );
}

function hexValue(char: string | undefined): number | "lowercase" | undefined {
  if (char === undefined) return undefined;
  const upper = HEX.indexOf(char);
  if (upper >= 0) return upper;
  return "abcdef".includes(char) ? "lowercase" : undefined;
}

/**
 * Returns the one canonical scope form of a decoded id or id segment.
 *
 * Space, `"`, `%`, `\`, `*`, `?`, every control character and every non-ASCII octet (as UTF-8) are
 * percent-encoded in uppercase hex (RFC 3986 §2.1); every other character stays raw, `/` and `::`
 * included. A literal `*` comes out as `%2A`, so it never reads as a wildcard.
 *
 * @param id - A well-formed Unicode string; a lone surrogate would not round-trip.
 */
export function encodeScopeId(id: string): string {
  let out = "";
  for (const byte of new TextEncoder().encode(id)) {
    if (mustEncode(byte)) {
      out += `%${HEX.charAt(byte >> 4)}${HEX.charAt(byte & 0xf)}`;
    } else {
      out += String.fromCharCode(byte);
    }
  }
  return out;
}

/**
 * Decodes one id segment of a scope token, refusing every form but the canonical one.
 *
 * The input holds only characters RFC 6749 §3.3 admits (the scope parser checks that first) and is
 * not a wildcard. The decoded bytes must be UTF-8.
 */
export function decodeScopeIdSegment(text: string): Result<string, IdEncodingProblem> {
  const bytes: number[] = [];
  let i = 0;
  while (i < text.length) {
    const char = text.charAt(i);
    if (char === "*" || char === "?") return err({ kind: "raw-reserved", at: i, character: char });
    if (char !== "%") {
      bytes.push(char.charCodeAt(0));
      i += 1;
      continue;
    }
    const high = hexValue(text[i + 1]);
    const low = hexValue(text[i + 2]);
    if (high === undefined || low === undefined)
      return err({ kind: "bad-percent-encoding", at: i });
    if (high === "lowercase" || low === "lowercase") return err({ kind: "lowercase-hex", at: i });
    const byte = high * 16 + low;
    if (!mustEncode(byte)) {
      return err({ kind: "non-canonical-encoding", at: i, character: String.fromCharCode(byte) });
    }
    bytes.push(byte);
    i += 3;
  }
  // NOTE: no specification governs this: our own design (S1); a BOM is kept as data and invalid
  // UTF-8 is refused, so decoding and encodeScopeId are exact inverses.
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  try {
    return ok(decoder.decode(new Uint8Array(bytes)));
  } catch (cause) {
    if (cause instanceof TypeError) return err({ kind: "not-utf8" });
    throw cause;
  }
}
