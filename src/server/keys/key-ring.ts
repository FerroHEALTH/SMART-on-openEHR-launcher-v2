// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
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
 * The environment variables of the keys (an empty value counts as unset for the optional ones).
 */
export const keyEnvironmentSchema = z.object({
  LAUNCHER_SIGNING_KEY_FILE: optionalFilePath,
  LAUNCHER_SIGNING_KEY_PREVIOUS_FILE: optionalFilePath,
  LAUNCHER_SEAL_KEY_FILE: z
    .string({ error: "is required: it names the file of the 256-bit sealing key" })
    .trim()
    .min(1, "must name a file"),
  LAUNCHER_SEAL_KEY_PREVIOUS_FILE: optionalFilePath,
});

/** Reads a whole file as UTF-8 text; injected so tests need no disk. */
export type ReadTextFile = (path: string) => Promise<string>;

/**
 * Loads the key ring from the files the environment names.
 *
 * An unset `LAUNCHER_SIGNING_KEY_FILE` generates a signing key, so tokens from an earlier
 * process stop verifying on restart; every other problem refuses to start.
 *
 * @throws {@link KeyConfigError} when a required variable is missing, a file cannot be read, a
 *   key is malformed or too weak, or a previous key repeats the current one.
 */
export async function loadKeyRing(
  env: Readonly<Record<string, string | undefined>>,
  readTextFile: ReadTextFile,
): Promise<KeyRing> {
  const parsed = keyEnvironmentSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new KeyConfigError("invalid-environment", `key configuration refused: ${problems}`, {
      cause: parsed.error,
    });
  }
  const vars = parsed.data;

  const read = async (variable: string, path: string): Promise<string> => {
    try {
      return await readTextFile(path);
    } catch (cause) {
      throw new KeyConfigError(
        "unreadable-file",
        `${variable} names ${path}, which cannot be read`,
        {
          cause,
        },
      );
    }
  };
  const signingFrom = async (variable: string, path: string): Promise<SigningKey> =>
    importSigningKey(await read(variable, path), variable);
  const sealingFrom = async (variable: string, path: string): Promise<SealingKey> =>
    importSealingKey(await read(variable, path), variable);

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
  const sealingCurrent = await sealingFrom("LAUNCHER_SEAL_KEY_FILE", vars.LAUNCHER_SEAL_KEY_FILE);
  const sealingPrevious =
    vars.LAUNCHER_SEAL_KEY_PREVIOUS_FILE === undefined
      ? undefined
      : await sealingFrom("LAUNCHER_SEAL_KEY_PREVIOUS_FILE", vars.LAUNCHER_SEAL_KEY_PREVIOUS_FILE);

  // NOTE: RFC 7517 §4.5: keys in one set need distinct kids, so a previous key equal to the
  // current one is a configuration mistake, refused at startup.
  if (signingPrevious?.kid === signingCurrent.kid) {
    throw new KeyConfigError(
      "duplicate-key",
      "LAUNCHER_SIGNING_KEY_PREVIOUS_FILE holds the same key as LAUNCHER_SIGNING_KEY_FILE",
    );
  }
  if (sealingPrevious?.kid === sealingCurrent.kid) {
    throw new KeyConfigError(
      "duplicate-key",
      "LAUNCHER_SEAL_KEY_PREVIOUS_FILE holds the same key as LAUNCHER_SEAL_KEY_FILE",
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
