// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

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

describe("getLauncherOrigin", () => {
  it("reads LAUNCHER_ORIGIN once per process", async () => {
    vi.stubEnv("LAUNCHER_ORIGIN", "https://launch.example.org");
    const { getLauncherOrigin } = await import("./runtime");
    expect(getLauncherOrigin()).toBe("https://launch.example.org");
    vi.stubEnv("LAUNCHER_ORIGIN", "https://other.example.org");
    expect(getLauncherOrigin()).toBe("https://launch.example.org");
  });

  it("throws a ConfigError naming the variable when LAUNCHER_ORIGIN is missing", async () => {
    vi.stubEnv("LAUNCHER_ORIGIN", undefined);
    const { getLauncherOrigin } = await import("./runtime");
    expect(() => getLauncherOrigin()).toThrow(
      expect.objectContaining({
        name: "ConfigError",
        kind: "invalid-origin",
        message: expect.stringContaining("LAUNCHER_ORIGIN is required"),
      }),
    );
  });
});
