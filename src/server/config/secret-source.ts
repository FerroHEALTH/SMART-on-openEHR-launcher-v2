// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../lib/result";

/**
 * Where a secret comes from: the variable that holds it, the file a `_FILE` variable names, or
 * neither. The value never appears in a message; only the variable names do.
 */
export type SecretSource =
  | { readonly kind: "value"; readonly variable: string; readonly value: string }
  | { readonly kind: "file"; readonly variable: string; readonly path: string }
  | { readonly kind: "unset" };

/** Reads a whole file as UTF-8 text; injected so tests need no disk. */
export type ReadTextFile = (path: string) => Promise<string>;

const present = (value: string | undefined): value is string =>
  value !== undefined && value.trim() !== "";

/**
 * Finds the source of the secret `name`: the variable `name` itself or the file `${name}_FILE`
 * names, an empty value counting as unset.
 *
 * @returns The source, or a message naming both variables when both are set.
 */
export function secretSource(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): Result<SecretSource, string> {
  // NOTE: no specification governs this: our own design (owner, 2026-12-11); a secret comes
  // from its variable or from a file, never from both.
  const value = env[name];
  const fileVariable = `${name}_FILE`;
  const path = env[fileVariable];
  if (present(value) && present(path)) {
    return err(
      `${name} and ${fileVariable} are both set: keep one, the value or the file that holds it`,
    );
  }
  if (present(value)) return ok({ kind: "value", variable: name, value });
  if (present(path)) return ok({ kind: "file", variable: fileVariable, path: path.trim() });
  return ok({ kind: "unset" });
}

/**
 * Reads the text of a value or file source; a file's one trailing line break is dropped.
 *
 * @throws The error of `readTextFile` when the file cannot be read.
 */
export async function readSecret(
  source: Exclude<SecretSource, { kind: "unset" }>,
  readTextFile: ReadTextFile,
): Promise<string> {
  if (source.kind === "value") return source.value;
  return (await readTextFile(source.path)).replace(/\r?\n$/, "");
}
