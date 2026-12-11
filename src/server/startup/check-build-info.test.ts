// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// NOTE: no specification governs this: our own design. The first import pays the Vite
// transform, so it runs here under the hook timeout and each test only re-evaluates it.
beforeAll(async () => {
  await import("./check-build-info");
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

describe("checkBuildInfoAtStartup", () => {
  it("stops the process with code 1 and names the variable when a value is refused", async () => {
    vi.stubEnv("LAUNCHER_VERSION", "1.2");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const exit = exitSpy();
    const { checkBuildInfoAtStartup } = await import("./check-build-info");

    expect(() => checkBuildInfoAtStartup(exit)).toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('the launcher cannot start: LAUNCHER_VERSION "1.2"'),
    );
  });

  it("lets the server start when the values parse", async () => {
    vi.stubEnv("LAUNCHER_VERSION", "dev");
    vi.stubEnv("LAUNCHER_REVISION", "unknown");
    const exit = exitSpy();
    const { checkBuildInfoAtStartup } = await import("./check-build-info");

    checkBuildInfoAtStartup(exit);
    expect(exit).not.toHaveBeenCalled();
  });
});
