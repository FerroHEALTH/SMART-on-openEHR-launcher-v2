// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { e2ePort, freePort } from "../e2e-support/ports";

const VARIABLE = "LAUNCHER_E2E_PORT_UNDER_TEST";

afterEach(() => {
  delete process.env[VARIABLE];
});

describe("freePort", () => {
  it("returns a port a server can then listen on", async () => {
    const port = await freePort();
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.on("error", reject);
      server.listen(port, resolve);
    });
    server.close();
    expect(port).toBeGreaterThan(0);
  });
});

describe("e2ePort", () => {
  it("honours a port the environment names", async () => {
    process.env[VARIABLE] = "3197";
    expect(await e2ePort(VARIABLE)).toBe(3197);
  });

  it("picks a free port when none is named and stores it for the workers", async () => {
    const port = await e2ePort(VARIABLE);
    expect(process.env[VARIABLE]).toBe(String(port));
    expect(await e2ePort(VARIABLE)).toBe(port);
  });

  for (const value of ["", "abc", "0", "65536", "3100.5", "-1"]) {
    it(`refuses "${value}" as a port`, async () => {
      process.env[VARIABLE] = value;
      await expect(e2ePort(VARIABLE)).rejects.toThrow(`${VARIABLE} must be a TCP port number`);
    });
  }
});
