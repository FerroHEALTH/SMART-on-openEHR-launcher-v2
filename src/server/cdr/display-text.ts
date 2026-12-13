// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** What a CDR's text that carries a character {@link isSafeDisplayText} refuses is told. */
export const UNSAFE_DISPLAY_TEXT = "carries a control or bidirectional formatting character";

function unsafe(code: number): boolean {
  return (
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/**
 * Tells whether a name a CDR gives of itself is safe to show beside the configured CDR's name: no
 * C0 or C1 control or DEL, and none of the bidirectional formatting characters U+200E, U+200F,
 * U+202A to U+202E and U+2066 to U+2069, which can make one name look like another.
 */
// NOTE: Unicode UAX #9 §2 lists the explicit directional formatting characters; refusing them in a
// CDR's self-description is no specification's rule: our own design (#295).
export function isSafeDisplayText(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0);
    if (code !== undefined && unsafe(code)) return false;
  }
  return true;
}
