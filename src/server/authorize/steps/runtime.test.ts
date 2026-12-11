// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testRsaPem, testSealText } from "../../../../tests/fixtures/test-keys";

// NOTE: no specification governs this: our own design. One RSA key for the file, generated
// before the tests, so no test generates a key inside its own time limit.
let signingPem: string;

beforeAll(async () => {
  signingPem = await testRsaPem();
});

// NOTE: no specification governs this: our own design. The first import pays the Vite transform
// of the step pages, which takes over 10 s on a loaded machine, so it runs here with its own limit.
beforeAll(async () => {
  await import("./runtime");
  vi.resetModules();
}, 60_000);

beforeEach(async () => {
  const dir = await mkdtemp(join(tmpdir(), "launcher-steps-"));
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

describe("serveStepsNow", () => {
  it("answers a GET without client_id with a page, never a redirect", async () => {
    const { serveStepsNow } = await import("./runtime");
    const response = await serveStepsNow(
      new Request("https://launch.example.org/auth/steps?response_type=code"),
      { kind: "plain" },
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });

  it("refuses a POST from another site with 403", async () => {
    const { serveStepsNow } = await import("./runtime");
    const response = await serveStepsNow(
      new Request("https://launch.example.org/auth/steps", {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
      }),
      { kind: "plain" },
    );
    expect(response.status).toBe(403);
    expect(await response.text()).toContain("posted from another site");
  });
});
