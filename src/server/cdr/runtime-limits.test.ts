// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// NOTE: no specification governs this: our own design. The first import pays the Vite
// transform, so it runs here under the hook timeout and each test only re-evaluates it.
beforeAll(async () => {
  await import("./runtime");
  vi.resetModules();
}, 60_000);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("the picker client of the configured CDR", () => {
  let server: Server;
  let base: string;

  beforeAll(async () => {
    server = createServer((_, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ restapi_specs_version: "1.1.0", padding: "x".repeat(4096) }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/rest/openehr/v1`;
  });

  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );

  it("refuses an answer over CDR_MAX_RESPONSE_BYTES with a clear error", async () => {
    vi.stubEnv("CDR_BASE_URL", base);
    vi.stubEnv("CDR_AUTH", "none");
    vi.stubEnv("CDR_USERNAME", "");
    vi.stubEnv("CDR_PASSWORD", "");
    vi.stubEnv("CDR_PASSWORD_FILE", "");
    vi.stubEnv("CDR_MAX_RESPONSE_BYTES", "1024");
    const { getCdrClient } = await import("./runtime");
    const error = await (await getCdrClient()).options().then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toMatchObject({
      name: "CdrError",
      kind: "malformed-response",
      message:
        "The configured CDR's answer to OPTIONS / is too large: the CDR answer exceeds 1024 octets, the most the launcher reads.",
    });
  });
});
