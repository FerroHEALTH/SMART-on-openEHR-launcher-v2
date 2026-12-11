#!/usr/bin/env node
// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Writes a fresh set of sandbox keys for a local run into one directory (default `.keys/`, which
// git ignores): `signing-key.pem`, a 2048-bit RSA key in PKCS #8 PEM for RS256, and `seal-key`,
// 32 random bytes in unpadded base64url for the JWE sealing key. Each file is mode 0600. It
// refuses to overwrite a key unless `--replace` is given, so a setup never loses its keys by
// accident; `--keep` leaves a complete set alone and succeeds. `--owner=<uid>:<gid>` hands the
// keys to that user, such as the image's 65532. `--print-env` prints the matching environment,
// with `LAUNCHER_ORIGIN` set to `http://localhost:<port>` (default 3000, the port of `pnpm dev`).

// Usage: node scripts/dev/generate-sandbox-keys.mjs [directory] [--replace | --keep]
//        [--owner=<uid>:<gid>] [--print-env] [--port=<port>]

import { generateKeyPairSync, randomBytes } from "node:crypto";
import { chownSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const printEnv = args.includes("--print-env");
const keep = args.includes("--keep");
const flag = args.includes("--replace") ? "w" : "wx";
if (keep && flag === "w") {
  console.error("--keep and --replace exclude each other");
  process.exit(1);
}
const ownerArg = args.find((arg) => arg.startsWith("--owner="));
const owner =
  ownerArg === undefined
    ? undefined
    : /^([0-9]+):([0-9]+)$/.exec(ownerArg.slice("--owner=".length));
if (owner === null) {
  console.error(`--owner must be <uid>:<gid> in numbers, not ${JSON.stringify(ownerArg)}`);
  process.exit(1);
}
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

const kept = keep && existsSync(signingPath) && existsSync(sealPath);
if (!kept) {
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
}

if (owner !== undefined) {
  const [uid, gid] = [Number(owner[1]), Number(owner[2])];
  for (const path of [dir, signingPath, sealPath]) chownSync(path, uid, gid);
}

if (printEnv) {
  process.stdout.write(
    `LAUNCHER_SIGNING_KEY_FILE=${signingPath}\nLAUNCHER_SEAL_KEY_FILE=${sealPath}\n` +
      `LAUNCHER_ORIGIN=http://localhost:${port}\n`,
  );
} else {
  console.warn(`${kept ? "kept the" : "wrote"} sandbox keys in ${dir}; never commit them`);
}
