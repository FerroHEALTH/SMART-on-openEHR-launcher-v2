// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { readFile } from "node:fs/promises";
import { type KeyRing, loadKeyRing } from "./key-ring";

let keyRing: Promise<KeyRing> | undefined;

/**
 * Returns the process's key ring, loaded from the environment on the first call.
 *
 * The server entry awaits it before it serves a request, so a bad key configuration stops the
 * server at startup.
 *
 * @throws {@link KeyConfigError} when the key configuration is refused.
 */
export function getKeyRing(): Promise<KeyRing> {
  keyRing ??= loadKeyRing(process.env, (path) => readFile(path, "utf8"));
  return keyRing;
}
