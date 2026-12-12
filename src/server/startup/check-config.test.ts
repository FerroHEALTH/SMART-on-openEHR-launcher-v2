// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import bundledFixture from "../../../fixtures/ferroehr-sandbox.json";
import { captureStderr } from "../../../tests/fixtures/log-capture";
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
    ["LAUNCHER_VERSION", { LAUNCHER_VERSION: "1.2" }, "LAUNCHER_VERSION `1.2`"],
    [
      "the sealing key",
      { LAUNCHER_SEAL_KEY_FILE: "" },
      "LAUNCHER_SEAL_KEY or LAUNCHER_SEAL_KEY_FILE is required",
    ],
    ["the CDR", { CDR_BASE_URL: "" }, "CDR_BASE_URL is required"],
  ])("stops the process with code 1 and names %s when it is refused", async (_, change, text) => {
    const stderr = captureStderr();
    const exit = exitSpy();
    const { checkConfigAtStartup } = await import("./check-config");

    await expect(checkConfigAtStartup(exit, inputs({ ...validEnv, ...change }))).rejects.toThrow(
      "exit 1",
    );
    expect(exit).toHaveBeenCalledWith(1);
    expect(stderr.lines()).toMatchObject([{ level: "error", event: "startup.refused" }]);
    expect(stderr.text()).toContain(text);
    expect(stderr.text()).toContain("run `pnpm configure`");
  });

  it("names the container's environment as the fix when LAUNCHER_RUNTIME=image, never pnpm or .env", async () => {
    const stderr = captureStderr();
    const { checkConfigAtStartup } = await import("./check-config");

    await expect(
      checkConfigAtStartup(
        exitSpy(),
        inputs({ ...validEnv, LAUNCHER_RUNTIME: "image", CDR_BASE_URL: "" }),
      ),
    ).rejects.toThrow("exit 1");
    expect(stderr.lines()).toMatchObject([
      {
        event: "startup.refused",
        runtime: "image",
        problems: [
          "CDR_BASE_URL is required: it names the ITS-REST root of the CDR, ending in /v1",
        ],
      },
    ]);
    const printed = stderr.text();
    expect(printed).toContain(
      "fix: set the variable in the container's environment, or put a secret in the file its _FILE variable names (a compose secret), then restart the container",
    );
    expect(printed).not.toContain("pnpm configure");
    expect(printed).not.toContain(".env");
  });

  it("refuses a LAUNCHER_RUNTIME other than image and names the local fix", async () => {
    const stderr = captureStderr();
    const { checkConfigAtStartup } = await import("./check-config");

    await expect(
      checkConfigAtStartup(exitSpy(), inputs({ ...validEnv, LAUNCHER_RUNTIME: "docker" })),
    ).rejects.toThrow("exit 1");
    expect(stderr.lines()).toMatchObject([{ event: "startup.refused", runtime: "local" }]);
    expect(stderr.text()).toContain("LAUNCHER_RUNTIME `docker` is not image");
    expect(stderr.text()).toContain("run `pnpm configure`");
  });

  it("prints every problem in one message", async () => {
    const stderr = captureStderr();
    const { checkConfigAtStartup } = await import("./check-config");

    await expect(checkConfigAtStartup(exitSpy(), inputs({}))).rejects.toThrow("exit 1");
    const lines = stderr.lines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      msg: expect.stringContaining("the launcher cannot start: 4 configuration problems"),
      problems: expect.arrayContaining([expect.stringContaining("LAUNCHER_ORIGIN")]),
    });
    expect(lines[0]?.["problems"]).toHaveLength(4);
  });

  it.each([
    ["an error that is not a configuration problem", new TypeError("leaked-value-7f3a")],
    ["a value that is not an error", "leaked-value-7f3a"],
  ])(
    "stops the process with code 1 when the check rejects with %s, printing no message or stack",
    async (_, failure) => {
      const stderr = captureStderr();
      const exit = exitSpy();
      const { checkConfigAtStartup } = await import("./check-config");

      await expect(
        checkConfigAtStartup(exit, inputs(validEnv), () => Promise.reject(failure)),
      ).rejects.toThrow("exit 1");
      expect(exit).toHaveBeenCalledWith(1);
      expect(stderr.lines()).toMatchObject([{ level: "error", event: "startup.check-failed" }]);
      const printed = stderr.text();
      expect(printed).toContain("the launcher cannot start: the configuration check failed");
      expect(printed).toContain(failure instanceof Error ? "TypeError" : "an unknown error");
      expect(printed).not.toContain("leaked-value-7f3a");
      expect(printed).not.toMatch(/\n\s+at /);
    },
  );

  it.each([
    [
      "a Basic login over http to a public host (RFC 7617 §4)",
      {
        CDR_BASE_URL: "http://cdr.example.org/rest/openehr/v1",
        CDR_AUTH: "basic",
        CDR_USERNAME: "launcher",
        CDR_PASSWORD: "leaked-password-91c2",
      },
      "CDR_BASE_URL uses http with CDR_AUTH=basic",
    ],
    [
      "a CA file that holds a private key",
      {
        CDR_AUTH: "basic",
        CDR_USERNAME: "launcher",
        CDR_PASSWORD_FILE: "/cdr-password",
        CDR_CA_FILE: "/ca.pem",
      },
      "CDR_CA_FILE names /ca.pem, which holds a PRIVATE KEY block",
    ],
    [
      "an ITS-REST version the launcher does not support",
      { CDR_ITS_REST_VERSION: "leaked-password-91c2" },
      "CDR_ITS_REST_VERSION must be one of the ITS-REST releases the launcher supports",
    ],
  ])("stops the process for %s and prints no secret", async (_, change, text) => {
    const stderr = captureStderr();
    const exit = exitSpy();
    const { checkConfigAtStartup } = await import("./check-config");
    const files = memoryFiles({
      "/seal": testSealText(),
      "/cdr-password": "leaked-password-91c2\n",
      "/ca.pem":
        "-----BEGIN PRIVATE KEY-----\nbGVha2VkLWtleS1ieXRlcw==\n-----END PRIVATE KEY-----\n",
    });

    await expect(
      checkConfigAtStartup(exit, {
        ...inputs({ ...validEnv, ...change }),
        readTextFile: files,
      }),
    ).rejects.toThrow("exit 1");
    const printed = stderr.text();
    expect(printed).toContain(text);
    expect(printed).not.toContain("leaked-password-91c2");
    expect(printed).not.toContain("bGVha2VkLWtleS1ieXRlcw==");
    expect(printed).not.toContain(testSealText());
  });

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
    const runtime = await runtimeConfigInputs();
    expect(runtime.env["LAUNCHER_ORIGIN"]).toBe("");
    await expect(runtime.readTextFile("/definitely/missing")).rejects.toThrow();
  });

  it("reads the dotenv file of pnpm start from the working directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "launcher-start-"));
    await writeFile(join(dir, ".env"), "LAUNCHER_ORIGIN=http://localhost:3000\n");
    try {
      const { runtimeConfigInputs } = await import("./check-config");
      expect((await runtimeConfigInputs(dir)).dotenvFiles).toEqual([
        { name: ".env", values: { LAUNCHER_ORIGIN: "http://localhost:3000" } },
      ]);
      expect((await runtimeConfigInputs(join(dir, "none"))).dotenvFiles).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("names an exported variable in the startup output", async () => {
    const stderr = captureStderr();
    const { checkConfigAtStartup } = await import("./check-config");
    await expect(
      checkConfigAtStartup(exitSpy(), {
        ...inputs({ ...validEnv, LAUNCHER_SEAL_KEY: "made-up-value" }),
        dotenvFiles: [{ name: ".env", values: { LAUNCHER_SEAL_KEY_FILE: "/seal" } }],
      }),
    ).rejects.toThrow("exit 1");
    const output = stderr.text();
    expect(output).toContain("LAUNCHER_SEAL_KEY and LAUNCHER_SEAL_KEY_FILE are both set");
    expect(output).toContain(
      "LAUNCHER_SEAL_KEY is exported in the environment (run `unset LAUNCHER_SEAL_KEY` or open a new terminal)",
    );
    expect(output).toContain("LAUNCHER_SEAL_KEY_FILE is in the dotenv file .env");
    expect(output).not.toContain("made-up-value");
  });
});
