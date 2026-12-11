// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { testSealText } from "../../../tests/fixtures/test-keys";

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

describe("getKeyRing", () => {
  it("loads the keys from the files process.env names, once per process", async () => {
    const dir = await mkdtemp(join(tmpdir(), "launcher-keys-"));
    const sealPath = join(dir, "seal-key");
    await writeFile(sealPath, testSealText(), { mode: 0o600 });
    vi.stubEnv("LAUNCHER_SEAL_KEY_FILE", sealPath);
    vi.stubEnv("LAUNCHER_SIGNING_KEY_FILE", "");

    const { getKeyRing } = await import("./runtime");
    const first = await getKeyRing();
    expect(await getKeyRing()).toBe(first);
    expect(first.sealing.current.secret).toHaveLength(32);
  });

  it("rejects with a KeyConfigError when the sealing key is not configured", async () => {
    vi.stubEnv("LAUNCHER_SEAL_KEY_FILE", undefined);
    const { getKeyRing } = await import("./runtime");
    // The module registry was reset, so the error class is compared by name and kind.
    await expect(getKeyRing()).rejects.toMatchObject({
      name: "KeyConfigError",
      kind: "invalid-environment",
    });
  });
});
