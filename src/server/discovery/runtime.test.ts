// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testSealText } from "../../../tests/fixtures/test-keys";

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), "launcher-discovery-"));
  const sealPath = join(dir, "seal-key");
  await writeFile(sealPath, testSealText(), { mode: 0o600 });
  vi.stubEnv("LAUNCHER_SEAL_KEY_FILE", sealPath);
  vi.stubEnv("LAUNCHER_SIGNING_KEY_FILE", "");
  vi.stubEnv("LAUNCHER_ORIGIN", "https://launch.example.org");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("serveDiscoveryNow", () => {
  it("builds the document under LAUNCHER_ORIGIN, never a request header", async () => {
    const { serveDiscoveryNow } = await import("./runtime");
    const response = await serveDiscoveryNow("smart-configuration", { kind: "plain" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      jwks_uri: "https://launch.example.org/.well-known/jwks.json",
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
