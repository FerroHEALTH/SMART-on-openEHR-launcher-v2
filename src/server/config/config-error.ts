// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/**
 * Why the launcher's configuration was refused at startup.
 *
 * - `invalid-origin`: `LAUNCHER_ORIGIN`.
 * - `invalid-build-info`: the build's version or commit.
 * - `invalid-cdr`: a `CDR_*` variable or the CDR password file.
 * - `invalid-fixture`: `LAUNCHER_FIXTURE_FILE` or the fixture it names.
 * - `invalid-remote-cdr`: a `REMOTE_CDR_*` variable or the remote CDR key it names.
 */
export type ConfigErrorKind =
  | "invalid-origin"
  | "invalid-build-info"
  | "invalid-cdr"
  | "invalid-fixture"
  | "invalid-remote-cdr";

/**
 * A refused configuration value. The server does not start with one; the message names the
 * variable and the problem.
 */
export class ConfigError extends Error {
  override readonly name = "ConfigError";

  readonly kind: ConfigErrorKind;

  /** Each problem on its own, naming its variable; one entry, the message, unless given. */
  readonly problems: readonly string[];

  constructor(
    kind: ConfigErrorKind,
    message: string,
    options?: { cause?: unknown; problems?: readonly string[] },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.kind = kind;
    this.problems = options?.problems ?? [message];
  }
}
