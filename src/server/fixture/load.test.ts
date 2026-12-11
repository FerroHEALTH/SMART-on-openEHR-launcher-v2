// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import bundled from "../../../fixtures/ferroehr-sandbox.json";
import { ConfigError } from "../config/config-error";
import { loadFixture } from "./load";

const files =
  (contents: Readonly<Record<string, string>>) =>
  async (path: string): Promise<string> => {
    const text = contents[path];
    if (text === undefined) {
      throw new Error(`ENOENT: ${path}`);
    }
    return text;
  };

const own = JSON.stringify({ ...bundled, description: "A self-hosted fixture" });

async function refusal(env: Record<string, string>, contents: Record<string, string> = {}) {
  const error = await loadFixture(env, files(contents), bundled).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConfigError);
  expect(error).toMatchObject({ kind: "invalid-fixture" });
  return error as ConfigError;
}

// NOTE: no specification governs this: our own design. The first import pays the Vite
// transform, so it runs here under the hook timeout and each test only re-evaluates it.
beforeAll(async () => {
  await import("./runtime");
  vi.resetModules();
}, 60_000);

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});

describe("loadFixture", () => {
  it.each([{}, { LAUNCHER_FIXTURE_FILE: "" }, { LAUNCHER_FIXTURE_FILE: "  " }])(
    "uses the bundled fixture when LAUNCHER_FIXTURE_FILE is unset (%j)",
    async (env) => {
      const fixture = await loadFixture(env, files({}), bundled);
      expect(fixture.description).toBe(bundled.description);
    },
  );

  it("reads the file LAUNCHER_FIXTURE_FILE names", async () => {
    const fixture = await loadFixture(
      { LAUNCHER_FIXTURE_FILE: "/fixtures/own.json" },
      files({ "/fixtures/own.json": own }),
      bundled,
    );
    expect(fixture.description).toBe("A self-hosted fixture");
  });

  it("refuses a file that cannot be read", async () => {
    const error = await refusal({ LAUNCHER_FIXTURE_FILE: "/missing.json" });
    expect(error.message).toBe("LAUNCHER_FIXTURE_FILE (/missing.json) cannot be read");
  });

  it("refuses a file that is not JSON", async () => {
    const error = await refusal({ LAUNCHER_FIXTURE_FILE: "/f.json" }, { "/f.json": "{" });
    expect(error.message).toBe("LAUNCHER_FIXTURE_FILE (/f.json) is not JSON");
  });

  it("refuses a file that repeats a member", async () => {
    const error = await refusal(
      { LAUNCHER_FIXTURE_FILE: "/f.json" },
      { "/f.json": '{"version":1,"version":1}' },
    );
    expect(error.message).toBe("LAUNCHER_FIXTURE_FILE (/f.json) repeats the member `version`");
  });

  it("refuses a file that fails the schema, naming each problem", async () => {
    const error = await refusal(
      { LAUNCHER_FIXTURE_FILE: "/f.json" },
      { "/f.json": JSON.stringify({ ...bundled, synthetic: false }) },
    );
    expect(error.message).toContain(
      "LAUNCHER_FIXTURE_FILE (/f.json) is not a valid launch fixture: synthetic: must be true",
    );
  });

  it("refuses a bundled fixture that fails the schema", async () => {
    const error = await loadFixture({}, files({}), { version: 1 }).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toMatchObject({ message: expect.stringContaining("the bundled fixture is not") });
  });
});

describe("getFixture", () => {
  it("loads the bundled fixture once per process", async () => {
    vi.stubEnv("LAUNCHER_FIXTURE_FILE", "");
    const { getFixture } = await import("./runtime");
    const first = getFixture();
    expect(getFixture()).toBe(first);
    expect((await first).patients).toHaveLength(24);
  });
});
