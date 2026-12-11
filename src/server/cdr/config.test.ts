// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { inspect } from "node:util";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ConfigError } from "../config/config-error";
import { loadCdrConfig } from "./config";

const PASSWORD = "s3cret-cdr-password";
const BASE = "https://cdr.example.org/rest/openehr/v1";
const basic = {
  CDR_BASE_URL: BASE,
  CDR_AUTH: "basic",
  CDR_USERNAME: "launcher",
  CDR_PASSWORD_FILE: "/run/secrets/cdr-password",
};

const files =
  (contents: Readonly<Record<string, string>>) =>
  async (path: string): Promise<string> => {
    const text = contents[path];
    if (text === undefined) {
      throw new Error(`ENOENT: ${path}`);
    }
    return text;
  };
const passwordFile = files({ "/run/secrets/cdr-password": `${PASSWORD}\n`, "/empty": "\n" });

async function refusal(env: Record<string, string | undefined>): Promise<ConfigError> {
  const error = await loadCdrConfig(env, passwordFile).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConfigError);
  expect(error).toMatchObject({ kind: "invalid-cdr" });
  expect((error as ConfigError).message).not.toContain(PASSWORD);
  return error as ConfigError;
}

// NOTE: no specification governs this: our own design. The first import pays the Vite
// transform, so it runs here under the hook timeout and each test only re-evaluates it.
beforeAll(async () => {
  await import("./runtime");
  vi.resetModules();
});

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
});

describe("loadCdrConfig", () => {
  it("builds the Basic credential from the user name and the password file (RFC 7617 §2)", async () => {
    const config = await loadCdrConfig(basic, passwordFile);
    expect(config.baseUrl).toBe(BASE);
    expect(config.requestTimeoutMs).toBe(30_000);
    expect(config.credential?.header()).toBe(
      `Basic ${Buffer.from(`launcher:${PASSWORD}`).toString("base64")}`,
    );
  });

  it("drops one trailing slash from the base URL", async () => {
    const config = await loadCdrConfig({ ...basic, CDR_BASE_URL: `${BASE}/` }, passwordFile);
    expect(config.baseUrl).toBe(BASE);
  });

  it("takes CDR_AUTH=none with no credential", async () => {
    const config = await loadCdrConfig({ CDR_BASE_URL: BASE, CDR_AUTH: "none" }, passwordFile);
    expect(config.credential).toBeNull();
  });

  it("reads CDR_REQUEST_TIMEOUT_MS", async () => {
    const config = await loadCdrConfig({ ...basic, CDR_REQUEST_TIMEOUT_MS: "5000" }, passwordFile);
    expect(config.requestTimeoutMs).toBe(5000);
  });

  it("never prints the credential when the configuration is logged or serialised", async () => {
    const config = await loadCdrConfig(basic, passwordFile);
    const header = config.credential?.header() ?? "";
    for (const text of [JSON.stringify(config), inspect(config), String(config.credential)]) {
      expect(text).not.toContain(PASSWORD);
      expect(text).not.toContain(header);
    }
  });

  it("refuses a missing CDR_BASE_URL", async () => {
    expect((await refusal({ CDR_AUTH: "none" })).message).toContain("CDR_BASE_URL is required");
  });

  it("refuses a CDR_AUTH other than basic or none", async () => {
    expect((await refusal({ ...basic, CDR_AUTH: "bearer" })).message).toContain(
      "CDR_AUTH must be basic or none",
    );
  });

  it.each([
    ["cdr.example.org/v1", "is not an absolute URL"],
    ["ftp://cdr.example.org/v1", "uses ftp"],
    ["https://user:pw@cdr.example.org/v1", "must not carry a user name or password"],
    ["https://cdr.example.org/v1?x=1", "must not carry a query or a fragment"],
    ["https://cdr.example.org/rest/openehr", "ending in /v1"],
  ])("refuses the base URL %s", async (value, message) => {
    expect((await refusal({ ...basic, CDR_BASE_URL: value })).message).toContain(message);
  });

  it("refuses a password in an environment variable", async () => {
    expect((await refusal({ ...basic, CDR_PASSWORD: PASSWORD })).message).toBe(
      "CDR_PASSWORD is refused: put the password in a file and name it in CDR_PASSWORD_FILE",
    );
  });

  it.each(["CDR_USERNAME", "CDR_PASSWORD_FILE"])("refuses basic without %s", async (name) => {
    expect((await refusal({ ...basic, [name]: undefined })).message).toBe(
      "CDR_AUTH is basic, so CDR_USERNAME and CDR_PASSWORD_FILE are required",
    );
  });

  it("refuses none with a user name", async () => {
    expect((await refusal({ ...basic, CDR_AUTH: "none" })).message).toContain(
      "CDR_AUTH is none, so CDR_USERNAME and CDR_PASSWORD_FILE must be unset",
    );
  });

  it("refuses a user name with a colon (RFC 7617 §2)", async () => {
    expect((await refusal({ ...basic, CDR_USERNAME: "a:b" })).message).toContain("colon");
  });

  it("refuses a password file that cannot be read", async () => {
    expect((await refusal({ ...basic, CDR_PASSWORD_FILE: "/missing" })).message).toBe(
      "CDR_PASSWORD_FILE names /missing, which cannot be read",
    );
  });

  it("refuses an empty password file", async () => {
    expect((await refusal({ ...basic, CDR_PASSWORD_FILE: "/empty" })).message).toBe(
      "CDR_PASSWORD_FILE names /empty, which is empty",
    );
  });

  it.each(["0", "-1", "1.5", "abc"])("refuses the timeout %s", async (value) => {
    expect((await refusal({ ...basic, CDR_REQUEST_TIMEOUT_MS: value })).message).toContain(
      "CDR_REQUEST_TIMEOUT_MS must be a whole number of milliseconds",
    );
  });
});

describe("getCdrConfig", () => {
  it("loads the configuration once per process", async () => {
    vi.stubEnv("CDR_BASE_URL", BASE);
    vi.stubEnv("CDR_AUTH", "none");
    vi.stubEnv("CDR_USERNAME", "");
    vi.stubEnv("CDR_PASSWORD_FILE", "");
    const { getCdrClient, getCdrConfig } = await import("./runtime");
    const first = getCdrConfig();
    expect(getCdrConfig()).toBe(first);
    expect((await first).baseUrl).toBe(BASE);
    expect(Object.keys(await getCdrClient())).toEqual(["get", "queryAql"]);
  });
});
