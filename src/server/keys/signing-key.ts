// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { calculateJwkThumbprint, exportJWK, generateKeyPair, importJWK, importPKCS8 } from "jose";
import { KeyConfigError } from "./key-config-error";

/** The one JWS algorithm the launcher signs tokens with. */
export const SIGNING_ALG = "RS256";

/** The smallest RSA modulus RFC 7518 §3.3 admits for RS256. */
export const MIN_RSA_MODULUS_BITS = 2048;

/** A public signing key as the key set publishes it: a bare JWK (RFC 7517 §4). */
export interface PublicSigningJwk {
  readonly kty: "RSA";
  readonly n: string;
  readonly e: string;
  readonly kid: string;
  readonly alg: typeof SIGNING_ALG;
  readonly use: "sig";
}

/** An RSA key pair that signs access tokens and `id_token`s, named by its `kid`. */
export interface SigningKey {
  readonly kid: string;
  readonly privateKey: CryptoKey;
  readonly publicKey: CryptoKey;
  readonly publicJwk: PublicSigningJwk;
}

/**
 * Imports an RSA private key in PKCS #8 PEM form as a {@link SigningKey}.
 *
 * @param source - The variable that named the file, for the error message.
 * @throws {@link KeyConfigError} `malformed-signing-key` when the text is not a PKCS #8 RSA
 *   private key, `weak-signing-key` when its modulus is under 2048 bits (RFC 7518 §3.3).
 */
export async function importSigningKey(pem: string, source: string): Promise<SigningKey> {
  let privateKey: CryptoKey;
  try {
    privateKey = await importPKCS8(pem, SIGNING_ALG, { extractable: true });
  } catch (cause) {
    throw new KeyConfigError(
      "malformed-signing-key",
      `${source} does not hold an RSA private key in PKCS #8 PEM form (\`-----BEGIN PRIVATE KEY-----\`)`,
      { cause },
    );
  }
  return fromPrivateKey(privateKey, source);
}

/**
 * Generates a fresh 2048-bit RSA {@link SigningKey}, for a server started without a key file.
 */
export async function generateSigningKey(): Promise<SigningKey> {
  const { privateKey } = await generateKeyPair(SIGNING_ALG, {
    modulusLength: MIN_RSA_MODULUS_BITS,
    extractable: true,
  });
  return fromPrivateKey(privateKey, "the generated signing key");
}

async function fromPrivateKey(privateKey: CryptoKey, source: string): Promise<SigningKey> {
  const { algorithm } = privateKey;
  const bits =
    "modulusLength" in algorithm && typeof algorithm.modulusLength === "number"
      ? algorithm.modulusLength
      : 0;
  if (bits < MIN_RSA_MODULUS_BITS) {
    throw new KeyConfigError(
      "weak-signing-key",
      `${source} holds a ${bits}-bit RSA key; RS256 needs ${MIN_RSA_MODULUS_BITS} bits or more (RFC 7518 section 3.3)`,
    );
  }
  const { n, e } = await exportJWK(privateKey);
  if (n === undefined || e === undefined) {
    throw new KeyConfigError("malformed-signing-key", `${source} has no RSA modulus or exponent`);
  }
  // NOTE: RFC 7638 §3: the kid is the SHA-256 JWK
  // thumbprint, so the same key file always publishes the same kid.
  const kid = await calculateJwkThumbprint({ kty: "RSA", n, e }, "sha256");
  const publicJwk: PublicSigningJwk = { kty: "RSA", n, e, kid, alg: SIGNING_ALG, use: "sig" };
  const publicKey = await importJWK({ kty: "RSA", n, e }, SIGNING_ALG);
  if (!(publicKey instanceof CryptoKey)) {
    throw new KeyConfigError("malformed-signing-key", `${source} has no usable public key`);
  }
  return { kid, privateKey, publicKey, publicJwk };
}
