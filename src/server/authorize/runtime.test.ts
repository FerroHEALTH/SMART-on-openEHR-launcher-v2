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
  const dir = await mkdtemp(join(tmpdir(), "launcher-authorize-"));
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

describe("serveAuthorizeNow", () => {
  it("answers a request without client_id with a page, never a redirect", async () => {
    const { serveAuthorizeNow } = await import("./runtime");
    const response = await serveAuthorizeNow(
      new Request("https://launch.example.org/auth/authorize?response_type=code"),
      { kind: "plain" },
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });
});
