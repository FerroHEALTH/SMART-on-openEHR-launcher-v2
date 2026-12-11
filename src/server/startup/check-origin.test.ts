// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// NOTE: no specification governs this: our own design. The first import pays the Vite
// transform, so it runs here under the hook timeout and each test only re-evaluates it.
beforeAll(async () => {
  await import("./check-origin");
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

describe("checkOriginAtStartup", () => {
  it("stops the process with code 1 and the reason when LAUNCHER_ORIGIN is refused", async () => {
    vi.stubEnv("LAUNCHER_ORIGIN", "http://launch.example.org");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const exit = exitSpy();
    const { checkOriginAtStartup } = await import("./check-origin");

    expect(() => checkOriginAtStartup(exit)).toThrow("exit 1");
    expect(exit).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("the launcher cannot start: LAUNCHER_ORIGIN uses http"),
    );
  });

  it("lets the server start when LAUNCHER_ORIGIN is an origin", async () => {
    vi.stubEnv("LAUNCHER_ORIGIN", "https://launch.example.org");
    const exit = exitSpy();
    const { checkOriginAtStartup } = await import("./check-origin");

    checkOriginAtStartup(exit);
    expect(exit).not.toHaveBeenCalled();
  });
});
