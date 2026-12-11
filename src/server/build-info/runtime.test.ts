// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const SHA = "64374254a1b2c3d4e5f60718293a4b5c6d7e8f90";
const BUILD_SHA = "0123456789abcdef0123456789abcdef01234567";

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

function stubBuild(version: string, revision: string) {
  vi.stubEnv("LAUNCHER_BUILD_VERSION", version);
  vi.stubEnv("LAUNCHER_BUILD_REVISION", revision);
}

describe("getBuildInfo", () => {
  it("reports the image's release version and commit over the local build's", async () => {
    stubBuild("0.0.0", BUILD_SHA);
    vi.stubEnv("LAUNCHER_VERSION", "0.2.0");
    vi.stubEnv("LAUNCHER_REVISION", SHA);
    const { getBuildInfo } = await import("./runtime");
    expect(getBuildInfo()).toEqual({
      version: { kind: "release", version: "0.2.0" },
      revision: { kind: "known", sha: SHA },
    });
  });

  it("reports a development image with an unknown commit as dev and unknown", async () => {
    stubBuild("0.0.0", BUILD_SHA);
    vi.stubEnv("LAUNCHER_VERSION", "dev");
    vi.stubEnv("LAUNCHER_REVISION", "unknown");
    const { getBuildInfo } = await import("./runtime");
    expect(getBuildInfo()).toEqual({
      version: { kind: "development" },
      revision: { kind: "unknown" },
    });
  });

  it("falls back to the package.json version and git commit of a local build", async () => {
    stubBuild("0.3.1", BUILD_SHA);
    vi.stubEnv("LAUNCHER_VERSION", undefined);
    vi.stubEnv("LAUNCHER_REVISION", undefined);
    const { getBuildInfo } = await import("./runtime");
    expect(getBuildInfo()).toEqual({
      version: { kind: "release", version: "0.3.1" },
      revision: { kind: "known", sha: BUILD_SHA },
    });
  });

  it("reports a local build outside a git checkout as unknown", async () => {
    stubBuild("0.0.0", "");
    vi.stubEnv("LAUNCHER_VERSION", undefined);
    vi.stubEnv("LAUNCHER_REVISION", undefined);
    const { getBuildInfo } = await import("./runtime");
    expect(getBuildInfo()).toEqual({
      version: { kind: "development" },
      revision: { kind: "unknown" },
    });
  });

  it("reads the environment once per process", async () => {
    vi.stubEnv("LAUNCHER_VERSION", "0.2.0");
    vi.stubEnv("LAUNCHER_REVISION", SHA);
    const { getBuildInfo } = await import("./runtime");
    const first = getBuildInfo();
    vi.stubEnv("LAUNCHER_VERSION", "0.9.0");
    expect(getBuildInfo()).toBe(first);
  });

  it("throws a ConfigError naming LAUNCHER_REVISION for a short SHA", async () => {
    vi.stubEnv("LAUNCHER_VERSION", "dev");
    vi.stubEnv("LAUNCHER_REVISION", "6437425");
    const { getBuildInfo } = await import("./runtime");
    expect(() => getBuildInfo()).toThrow(
      expect.objectContaining({
        name: "ConfigError",
        kind: "invalid-build-info",
        message: expect.stringContaining("LAUNCHER_REVISION"),
      }),
    );
  });
});
