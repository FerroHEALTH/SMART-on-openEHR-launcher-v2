// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { generateKeyPairSync } from "node:crypto";
import { base64url } from "jose";

/**
 * Generates a throwaway RSA private key in PKCS #8 PEM form for a test; no key is committed.
 *
 * Node's own generator makes it, so a test can also ask for a key too weak for RS256.
 */
export async function testRsaPem(modulusLength = 2048): Promise<string> {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength });
  return privateKey.export({ type: "pkcs8", format: "pem" }).toString();
}

/** Generates a throwaway sealing key file text: 32 random bytes in unpadded base64url. */
export function testSealText(): string {
  return `${base64url.encode(crypto.getRandomValues(new Uint8Array(32)))}\n`;
}

/** Returns a file reader over an in-memory map of path to text, for key loading tests. */
export function memoryFiles(files: Readonly<Record<string, string>>) {
  return async (path: string): Promise<string> => {
    const text = files[path];
    if (text === undefined) {
      throw new Error(`ENOENT: ${path}`);
    }
    return text;
  };
}
