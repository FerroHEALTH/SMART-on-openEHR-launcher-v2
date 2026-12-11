// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import bundledFixture from "../../../fixtures/ferroehr-sandbox.json";
import { memoryFiles, testSealText } from "../../../tests/fixtures/test-keys";
import type { ConfigInputs } from "../config/problems";

// NOTE: no specification governs this: our own design. The first import pays the Vite
// transform, so it runs here under the hook timeout and each test only re-evaluates it.
beforeAll(async () => {
  await import("./check-config");
  vi.resetModules();
}, 60_000);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.restoreAllMocks();
});

const exitSpy = () =>
  vi.fn((code: number): never => {
    throw new Error(`exit ${code}`);
  });

const inputs = (env: Record<string, string | undefined>): ConfigInputs => ({
  env,
  readTextFile: memoryFiles({ "/seal": testSealText() }),
  bundledFixture,
  buildDefaults: { version: "0.0.0", revision: "" },
});

const validEnv = {
  LAUNCHER_ORIGIN: "https://launch.example.org",
  LAUNCHER_SEAL_KEY_FILE: "/seal",
  CDR_BASE_URL: "https://cdr.example.org/rest/openehr/v1",
  CDR_AUTH: "none",
};

describe("checkConfigAtStartup", () => {
  it.each([
    [
      "LAUNCHER_ORIGIN",
      { LAUNCHER_ORIGIN: "http://launch.example.org" },
      "LAUNCHER_ORIGIN uses http",
    ],
    ["LAUNCHER_VERSION", { LAUNCHER_VERSION: "1.2" }, 'LAUNCHER_VERSION "1.2"'],
    [
      "the sealing key",
      { LAUNCHER_SEAL_KEY_FILE: "" },
      "LAUNCHER_SEAL_KEY or LAUNCHER_SEAL_KEY_FILE is required",
    ],
    ["the CDR", { CDR_BASE_URL: "" }, "CDR_BASE_URL is required"],
  ])("stops the process with code 1 and names %s when it is refused", async (_, change, text) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const exit = exitSpy();
    const { checkConfigAtStartup } = await import("./check-config");

    await expect(checkConfigAtStartup(exit, inputs({ ...validEnv, ...change }))).rejects.toThrow(
      "exit 1",
    );
    expect(exit).toHaveBeenCalledWith(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.stringContaining(text));
    expect(log).toHaveBeenCalledWith(expect.stringContaining("run `pnpm configure`"));
  });

  it("prints every problem in one message", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { checkConfigAtStartup } = await import("./check-config");

    await expect(checkConfigAtStartup(exitSpy(), inputs({}))).rejects.toThrow("exit 1");
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("the launcher cannot start: 4 configuration problems"),
    );
  });

  it.each([
    ["an error that is not a configuration problem", new TypeError("leaked-value-7f3a")],
    ["a value that is not an error", "leaked-value-7f3a"],
  ])(
    "stops the process with code 1 when the check rejects with %s, printing no message or stack",
    async (_, failure) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const exit = exitSpy();
      const { checkConfigAtStartup } = await import("./check-config");

      await expect(
        checkConfigAtStartup(exit, inputs(validEnv), () => Promise.reject(failure)),
      ).rejects.toThrow("exit 1");
      expect(exit).toHaveBeenCalledWith(1);
      expect(log).toHaveBeenCalledTimes(1);
      const printed = log.mock.calls.flat().map(String).join("\n");
      expect(printed).toContain("the launcher cannot start: the configuration check failed");
      expect(printed).toContain(failure instanceof Error ? "TypeError" : "an unknown error");
      expect(printed).not.toContain("leaked-value-7f3a");
      expect(printed).not.toMatch(/\n\s+at /);
    },
  );

  it("lets the server start when the configuration loads", async () => {
    const exit = exitSpy();
    const { checkConfigAtStartup } = await import("./check-config");

    await checkConfigAtStartup(exit, inputs(validEnv));
    expect(exit).not.toHaveBeenCalled();
  });

  it("reads the process environment by default", async () => {
    vi.stubEnv("LAUNCHER_ORIGIN", "");
    vi.stubEnv("CDR_BASE_URL", "");
    const { runtimeConfigInputs } = await import("./check-config");
    const runtime = runtimeConfigInputs();
    expect(runtime.env["LAUNCHER_ORIGIN"]).toBe("");
    await expect(runtime.readTextFile("/definitely/missing")).rejects.toThrow();
  });
});
