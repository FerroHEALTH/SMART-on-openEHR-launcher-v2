// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { err, ok, type Result } from "../../lib/result";
import { readSecret, type SecretSource, secretSource } from "../config/secret-source";
import { KeyConfigError } from "./key-config-error";
import { importSealingKey, type SealingKey } from "./sealing-key";
import {
  generateSigningKey,
  importSigningKey,
  type PublicSigningJwk,
  type SigningKey,
} from "./signing-key";

/**
 * The keys that sign tokens: the current key signs, the previous one stays published so the
 * tokens it signed verify until they expire.
 */
export interface SigningKeys {
  readonly current: SigningKey;
  readonly previous?: SigningKey;
}

/** The keys that seal JWE artefacts: the current key seals, the previous one only opens. */
export interface SealingKeys {
  readonly current: SealingKey;
  readonly previous?: SealingKey;
}

/** Every key the launcher holds, loaded once at startup. */
export interface KeyRing {
  readonly signing: SigningKeys;
  readonly sealing: SealingKeys;
}

/** A JWK Set (RFC 7517 §5) that holds only public signing keys. */
export interface PublicJwkSet {
  readonly keys: readonly PublicSigningJwk[];
}

const filePath = z.string().trim().min(1, "must name a file");
const optionalFilePath = z.preprocess(
  (value) => (value === "" ? undefined : value),
  filePath.optional(),
);

/**
 * The environment variables of the keys; an empty value counts as unset. A sealing key comes
 * from its variable or from the file its `_FILE` variable names, never both
 * ({@link secretSource}); the signing key, a multi-line PEM, from a file only.
 */
export const keyEnvironmentSchema = z.object({
  LAUNCHER_SIGNING_KEY_FILE: optionalFilePath,
  LAUNCHER_SIGNING_KEY_PREVIOUS_FILE: optionalFilePath,
  LAUNCHER_SEAL_KEY_FILE: optionalFilePath,
  LAUNCHER_SEAL_KEY_PREVIOUS_FILE: optionalFilePath,
});

/** Reads a whole file as UTF-8 text; injected so tests need no disk. */
export type ReadTextFile = (path: string) => Promise<string>;

type KeySource = Exclude<SecretSource, { kind: "unset" }>;

/** Collects every problem of the key variables, or returns the two sealing key sources. */
function sealingSources(
  env: Readonly<Record<string, string | undefined>>,
): Result<{ current: KeySource; previous: KeySource | undefined }, string[]> {
  const problems: string[] = [];
  const parsed = keyEnvironmentSchema.safeParse(env);
  if (!parsed.success) {
    problems.push(
      ...parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    );
  }
  const current = secretSource(env, "LAUNCHER_SEAL_KEY");
  const previous = secretSource(env, "LAUNCHER_SEAL_KEY_PREVIOUS");
  if (!current.ok) problems.push(current.error);
  else if (current.value.kind === "unset") {
    problems.push(
      "LAUNCHER_SEAL_KEY or LAUNCHER_SEAL_KEY_FILE is required: it holds the 256-bit sealing key",
    );
  }
  if (!previous.ok) problems.push(previous.error);
  if (problems.length > 0 || !current.ok || !previous.ok || current.value.kind === "unset") {
    return err(problems);
  }
  return ok({
    current: current.value,
    previous: previous.value.kind === "unset" ? undefined : previous.value,
  });
}

/**
 * Loads the key ring from the environment and the files it names.
 *
 * An unset `LAUNCHER_SIGNING_KEY_FILE` generates a signing key, so tokens from an earlier
 * process stop verifying on restart; every other problem refuses to start.
 *
 * @throws {@link KeyConfigError} when a required variable is missing, a value and its file are
 *   both set, a file cannot be read, a key is malformed or too weak, or a previous key repeats
 *   the current one.
 */
export async function loadKeyRing(
  env: Readonly<Record<string, string | undefined>>,
  readTextFile: ReadTextFile,
): Promise<KeyRing> {
  const sources = sealingSources(env);
  if (!sources.ok) {
    throw new KeyConfigError(
      "invalid-environment",
      `key configuration refused: ${sources.error.join("; ")}`,
      { problems: sources.error },
    );
  }
  const vars = keyEnvironmentSchema.parse(env);

  const read = async (source: KeySource): Promise<string> => {
    try {
      return await readSecret(source, readTextFile);
    } catch (cause) {
      const path = source.kind === "file" ? source.path : "";
      throw new KeyConfigError(
        "unreadable-file",
        `${source.variable} names ${path}, which cannot be read`,
        {
          cause,
        },
      );
    }
  };
  const signingFrom = async (variable: string, path: string): Promise<SigningKey> =>
    importSigningKey(await read({ kind: "file", variable, path }), variable);
  const sealingFrom = async (source: KeySource): Promise<SealingKey> =>
    importSealingKey(await read(source), source.variable);

  const signingCurrent =
    vars.LAUNCHER_SIGNING_KEY_FILE === undefined
      ? await generateSigningKey()
      : await signingFrom("LAUNCHER_SIGNING_KEY_FILE", vars.LAUNCHER_SIGNING_KEY_FILE);
  const signingPrevious =
    vars.LAUNCHER_SIGNING_KEY_PREVIOUS_FILE === undefined
      ? undefined
      : await signingFrom(
          "LAUNCHER_SIGNING_KEY_PREVIOUS_FILE",
          vars.LAUNCHER_SIGNING_KEY_PREVIOUS_FILE,
        );
  const sealingCurrent = await sealingFrom(sources.value.current);
  const previousSource = sources.value.previous;
  const sealingPrevious =
    previousSource === undefined ? undefined : await sealingFrom(previousSource);

  // NOTE: RFC 7517 §4.5: keys in one set need distinct kids, so a previous key equal to the
  // current one is a configuration mistake, refused at startup.
  if (signingPrevious?.kid === signingCurrent.kid) {
    throw new KeyConfigError(
      "duplicate-key",
      "LAUNCHER_SIGNING_KEY_PREVIOUS_FILE holds the same key as LAUNCHER_SIGNING_KEY_FILE",
    );
  }
  if (previousSource !== undefined && sealingPrevious?.kid === sealingCurrent.kid) {
    throw new KeyConfigError(
      "duplicate-key",
      `${previousSource.variable} holds the same key as ${sources.value.current.variable}`,
    );
  }

  return {
    signing: signingPrevious
      ? { current: signingCurrent, previous: signingPrevious }
      : { current: signingCurrent },
    sealing: sealingPrevious
      ? { current: sealingCurrent, previous: sealingPrevious }
      : { current: sealingCurrent },
  };
}

/**
 * Returns the public JWK Set of the signing keys: the current key first, then the previous one.
 *
 * Only the members of {@link PublicSigningJwk} are copied, so no private member can leak.
 */
export function publicJwkSet(signing: SigningKeys): PublicJwkSet {
  const keys = [signing.current, ...(signing.previous ? [signing.previous] : [])];
  return {
    keys: keys.map(({ publicJwk: { kty, n, e, kid, alg, use } }) => ({ kty, n, e, kid, alg, use })),
  };
}

/** Returns every signing key a token may name: the current key, then the previous one. */
export function verificationKeys(signing: SigningKeys): readonly SigningKey[] {
  return signing.previous ? [signing.current, signing.previous] : [signing.current];
}

/** Returns every sealing key an artefact may name: the current key, then the previous one. */
export function openingKeys(sealing: SealingKeys): readonly SealingKey[] {
  return sealing.previous ? [sealing.current, sealing.previous] : [sealing.current];
}
