#!/usr/bin/env node
// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

// Writes a fresh set of sandbox keys for a local run into one directory (default `.keys/`, which
// git ignores): `signing-key.pem`, a 2048-bit RSA key in PKCS #8 PEM for RS256, and `seal-key`,
// 32 random bytes in unpadded base64url for the JWE sealing key. Each file is mode 0600. It
// refuses to overwrite a key unless `--replace` is given, so a setup never loses its keys by
// accident; `--keep` leaves a complete set alone and succeeds. `--owner=<uid>:<gid>` hands the
// keys to that user, such as the image's 65532. The compose stack and the e2e journeys use it;
// a local run uses `pnpm configure`, which writes `.env`.

// Usage: node scripts/dev/generate-sandbox-keys.mjs [directory] [--replace | --keep]
//        [--owner=<uid>:<gid>]

import { generateKeyPairSync, randomBytes } from "node:crypto";
import { chownSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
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

console.warn(`${kept ? "kept the" : "wrote"} sandbox keys in ${dir}; never commit them`);
