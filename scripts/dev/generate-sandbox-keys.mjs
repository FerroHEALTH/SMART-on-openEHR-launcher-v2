#!/usr/bin/env node
// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Writes a fresh set of sandbox keys for a local run into one directory (default `.keys/`, which
// git ignores): `signing-key.pem`, a 2048-bit RSA key in PKCS #8 PEM for RS256, and `seal-key`,
// 32 random bytes in unpadded base64url for the JWE sealing key. Each file is mode 0600. It
// refuses to overwrite a key unless `--replace` is given, so a setup never loses its keys by
// accident. `--print-env` prints the matching environment, with `LAUNCHER_ORIGIN` set to
// `http://localhost:<port>` (default 3000, the port of `pnpm dev`).
//
// Usage: node scripts/dev/generate-sandbox-keys.mjs [directory] [--replace] [--print-env]
//        [--port=<port>]

import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const printEnv = args.includes("--print-env");
const flag = args.includes("--replace") ? "w" : "wx";
const dir = resolve(args.find((arg) => !arg.startsWith("--")) ?? ".keys");
const portArg = args.find((arg) => arg.startsWith("--port="));
const port = portArg === undefined ? "3000" : portArg.slice("--port=".length);
if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) {
  console.error(`--port must be a TCP port from 1 to 65535, not ${JSON.stringify(port)}`);
  process.exit(1);
}

mkdirSync(dir, { recursive: true, mode: 0o700 });

const signingPath = resolve(dir, "signing-key.pem");
const sealPath = resolve(dir, "seal-key");

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs8", format: "pem" });
const seal = `${randomBytes(32).toString("base64url")}\n`;

try {
  writeFileSync(signingPath, pem, { mode: 0o600, flag });
  writeFileSync(sealPath, seal, { mode: 0o600, flag });
} catch (error) {
  console.error(`refusing to overwrite a key in ${dir}: ${error.message}`);
  process.exit(1);
}

if (printEnv) {
  process.stdout.write(
    `LAUNCHER_SIGNING_KEY_FILE=${signingPath}\nLAUNCHER_SEAL_KEY_FILE=${sealPath}\n` +
      `LAUNCHER_ORIGIN=http://localhost:${port}\n`,
  );
} else {
  console.warn(`wrote sandbox keys to ${dir}; never commit them`);
}
