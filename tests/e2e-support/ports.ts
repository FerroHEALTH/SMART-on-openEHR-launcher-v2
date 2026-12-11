// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createServer } from "node:net";

/** Asks the system for a TCP port no socket holds now, by binding port 0 on every address. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, () => {
      const address = server.address();
      server.close(() => {
        if (address !== null && typeof address === "object") {
          resolve(address.port);
        } else {
          reject(new Error("the probe socket has no TCP address"));
        }
      });
    });
  });
}

/**
 * Returns the port the environment variable names, or picks a free one and stores it there.
 *
 * Playwright evaluates the config again in every worker, and a worker inherits the runner's
 * environment, so the runner's pick reaches each worker unchanged.
 *
 * @throws Error when the variable holds something other than a TCP port number.
 */
export async function e2ePort(variable: string): Promise<number> {
  const given = process.env[variable];
  const value = given ?? String(await freePort());
  const port = Number(value);
  if (!/^\d+$/.test(value) || port < 1 || port > 65_535) {
    throw new Error(`${variable} must be a TCP port number from 1 to 65535, got "${value}"`);
  }
  process.env[variable] = value;
  return port;
}
