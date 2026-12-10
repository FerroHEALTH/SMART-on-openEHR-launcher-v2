// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** Why the key configuration was refused at startup. */
export type KeyConfigErrorKind =
  | "invalid-environment"
  | "unreadable-file"
  | "malformed-signing-key"
  | "weak-signing-key"
  | "malformed-sealing-key"
  | "duplicate-key";

/**
 * A refused key configuration. The server does not start with one; the message names the
 * variable and the problem, never the key material.
 */
export class KeyConfigError extends Error {
  override readonly name = "KeyConfigError";

  readonly kind: KeyConfigErrorKind;

  constructor(kind: KeyConfigErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.kind = kind;
  }
}
