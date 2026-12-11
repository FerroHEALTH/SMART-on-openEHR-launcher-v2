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
  await import("./check-keys");
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.restoreAllMocks();
});

const exitSpy = () =>
  vi.fn((code: number): never => {
    throw new Error(`exit ${code}`);
  });

describe("checkKeysAtStartup", () => {
  it("stops the process with code 1 and the reason when the keys are refused", async () => {
    vi.stubEnv("LAUNCHER_SEAL_KEY_FILE", "");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const exit = exitSpy();
    const { checkKeysAtStartup } = await import("./check-keys");

    await expect(checkKeysAtStartup(exit)).rejects.toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("the launcher cannot start: key configuration refused"),
    );
  });

  it("lets the server start when the keys load", async () => {
    const dir = await mkdtemp(join(tmpdir(), "launcher-keys-"));
    const sealPath = join(dir, "seal-key");
    await writeFile(sealPath, testSealText(), { mode: 0o600 });
    vi.stubEnv("LAUNCHER_SEAL_KEY_FILE", sealPath);
    const exit = exitSpy();
    const { checkKeysAtStartup } = await import("./check-keys");

    await checkKeysAtStartup(exit);
    expect(exit).not.toHaveBeenCalled();
  });
});
