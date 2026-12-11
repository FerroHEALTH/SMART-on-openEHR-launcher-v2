// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** Why the launcher's configuration was refused at startup. */
export type ConfigErrorKind = "invalid-origin" | "invalid-build-info";

/**
 * A refused configuration value. The server does not start with one; the message names the
 * variable and the problem.
 */
export class ConfigError extends Error {
  override readonly name = "ConfigError";

  readonly kind: ConfigErrorKind;

  constructor(kind: ConfigErrorKind, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.kind = kind;
  }
}
