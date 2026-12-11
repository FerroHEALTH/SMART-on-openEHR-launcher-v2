// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testRsaPem, testSealText } from "../../../tests/fixtures/test-keys";

// NOTE: no specification governs this: our own design. One RSA key per file, written to a file,
// so no test generates a key inside its own time limit.
let signingPem: string;

beforeAll(async () => {
  signingPem = await testRsaPem();
});

// NOTE: no specification governs this: our own design. The first import pays the Vite
// transform, so it runs here under the hook timeout and each test only re-evaluates it.
beforeAll(async () => {
  await import("./runtime");
  vi.resetModules();
}, 60_000);

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), "launcher-discovery-"));
  const sealPath = join(dir, "seal-key");
  const signPath = join(dir, "signing-key.pem");
  await writeFile(sealPath, testSealText(), { mode: 0o600 });
  await writeFile(signPath, signingPem, { mode: 0o600 });
  vi.stubEnv("LAUNCHER_SEAL_KEY_FILE", sealPath);
  vi.stubEnv("LAUNCHER_SIGNING_KEY_FILE", signPath);
  vi.stubEnv("LAUNCHER_ORIGIN", "https://launch.example.org");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("serveDiscoveryNow", () => {
  it("builds the document under LAUNCHER_ORIGIN, never a request header", async () => {
    vi.stubEnv("CDR_BASE_URL", "https://cdr.example.org/rest/openehr/v1");
    vi.stubEnv("CDR_AUTH", "none");
    vi.stubEnv("CDR_ITS_REST_VERSION", "1.0.3");
    const { serveDiscoveryNow } = await import("./runtime");
    const response = await serveDiscoveryNow("smart-configuration", { kind: "plain" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      jwks_uri: "https://launch.example.org/.well-known/jwks.json",
    });
  });

  it("names the release CDR_ITS_REST_VERSION sets as the version of org.openehr.rest", async () => {
    vi.stubEnv("CDR_BASE_URL", "https://cdr.example.org/rest/openehr/v1");
    vi.stubEnv("CDR_AUTH", "none");
    vi.stubEnv("CDR_ITS_REST_VERSION", "1.0.3");
    const { serveDiscoveryNow } = await import("./runtime");
    const response = await serveDiscoveryNow("smart-configuration", { kind: "plain" });
    expect(await response.json()).toMatchObject({
      services: { "org.openehr.rest": { version: "1.0.3" } },
    });
  });
});

describe("serveSimKeySetNow", () => {
  it("answers 404 under a code this process did not seal", async () => {
    const { serveSimKeySetNow } = await import("./runtime");
    const response = await serveSimKeySetNow("eyJhbGciOiJkaXIifQ..aXY.Y2lwaGVy.dGFn");
    expect(response.status).toBe(404);
  });
});
