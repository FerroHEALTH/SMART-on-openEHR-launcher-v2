// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { inspect } from "node:util";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ConfigError } from "../config/config-error";
import { CdrCredential, cdrEndpointFlags, loadCdrConfig } from "./config";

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
}, 60_000);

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
    expect(config.credential?.passwordVariable).toBe("CDR_PASSWORD_FILE");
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

  it("builds the Basic credential from the user name and CDR_PASSWORD (RFC 7617 §2)", async () => {
    const config = await loadCdrConfig(
      { ...basic, CDR_PASSWORD_FILE: undefined, CDR_PASSWORD: PASSWORD },
      passwordFile,
    );
    const token = Buffer.from(`launcher:${PASSWORD}`, "utf8").toString("base64");
    expect(config.credential?.header()).toBe(`Basic ${token}`);
    expect(config.credential?.passwordVariable).toBe("CDR_PASSWORD");
  });

  it("refuses CDR_PASSWORD and CDR_PASSWORD_FILE set at once", async () => {
    expect((await refusal({ ...basic, CDR_PASSWORD: PASSWORD })).message).toBe(
      "CDR configuration refused: CDR_PASSWORD and CDR_PASSWORD_FILE are both set: keep one, the value or the file that holds it",
    );
  });

  it("refuses basic without CDR_USERNAME", async () => {
    expect((await refusal({ ...basic, CDR_USERNAME: undefined })).message).toBe(
      "CDR configuration refused: CDR_AUTH is basic, so CDR_USERNAME is required",
    );
  });

  it("refuses basic without CDR_PASSWORD or CDR_PASSWORD_FILE", async () => {
    expect((await refusal({ ...basic, CDR_PASSWORD_FILE: undefined })).message).toBe(
      "CDR configuration refused: CDR_AUTH is basic, so CDR_PASSWORD or CDR_PASSWORD_FILE is required",
    );
  });

  it.each([
    ["a user name", { CDR_AUTH: "none", CDR_PASSWORD_FILE: undefined }],
    [
      "a password",
      {
        CDR_AUTH: "none",
        CDR_USERNAME: undefined,
        CDR_PASSWORD_FILE: undefined,
        CDR_PASSWORD: PASSWORD,
      },
    ],
    ["a password file", { CDR_AUTH: "none", CDR_USERNAME: undefined }],
  ])("refuses none with %s", async (_, change) => {
    expect((await refusal({ ...basic, ...change })).message).toBe(
      "CDR configuration refused: CDR_AUTH is none, so CDR_USERNAME, CDR_PASSWORD and CDR_PASSWORD_FILE must be unset",
    );
  });

  it("lists every problem at once", async () => {
    const error = await refusal({
      CDR_BASE_URL: "ftp://cdr.example.org/v1",
      CDR_AUTH: "basic",
      CDR_USERNAME: "a:b",
    });
    expect(error.problems).toEqual([
      "CDR_BASE_URL uses ftp; it must use https or http",
      "CDR_USERNAME must not contain a colon (RFC 7617 section 2)",
      "CDR_AUTH is basic, so CDR_PASSWORD or CDR_PASSWORD_FILE is required",
    ]);
  });

  it("lists every schema problem at once", async () => {
    const error = await refusal({ CDR_PASSWORD: PASSWORD, CDR_PASSWORD_FILE: "/p" });
    expect(error.problems).toEqual([
      "CDR_BASE_URL is required: it names the ITS-REST root of the CDR, ending in /v1",
      "CDR_AUTH must be basic or none",
      "CDR_PASSWORD and CDR_PASSWORD_FILE are both set: keep one, the value or the file that holds it",
    ]);
  });

  it("refuses a user name with a colon (RFC 7617 §2)", async () => {
    expect((await refusal({ ...basic, CDR_USERNAME: "a:b" })).message).toContain("colon");
  });

  it("refuses a password file that cannot be read", async () => {
    expect((await refusal({ ...basic, CDR_PASSWORD_FILE: "/missing" })).message).toBe(
      "CDR configuration refused: CDR_PASSWORD_FILE names /missing, which cannot be read",
    );
  });

  it("refuses an empty password file", async () => {
    expect((await refusal({ ...basic, CDR_PASSWORD_FILE: "/empty" })).message).toBe(
      "CDR configuration refused: CDR_PASSWORD_FILE names /empty, which is empty",
    );
  });

  it.each(["0", "-1", "1.5", "abc"])("refuses the timeout %s", async (value) => {
    expect((await refusal({ ...basic, CDR_REQUEST_TIMEOUT_MS: value })).message).toContain(
      "CDR_REQUEST_TIMEOUT_MS must be a whole number of milliseconds",
    );
  });
});

describe("the proxy's CDR settings (docs/architecture.md section 4)", () => {
  it("defaults the connect timeout, the size cap and both features", async () => {
    expect(await loadCdrConfig(basic, passwordFile)).toMatchObject({
      connectTimeoutMs: 2000,
      publicBaseUrl: null,
      maxResponseBytes: 16_777_216,
      maxRequestBytes: 4_194_304,
      adl2Templates: true,
      storedQueries: true,
    });
  });

  it("reads each setting", async () => {
    const config = await loadCdrConfig(
      {
        ...basic,
        CDR_CONNECT_TIMEOUT_MS: "500",
        CDR_PUBLIC_BASE_URL: "https://sandbox.example.org/ferroehr/rest/openehr/v1/",
        CDR_MAX_RESPONSE_BYTES: "1024",
        CDR_MAX_REQUEST_BYTES: "512",
        CDR_ADL2_TEMPLATES: "false",
        CDR_STORED_QUERIES: "false",
      },
      passwordFile,
    );
    expect(config).toMatchObject({
      connectTimeoutMs: 500,
      publicBaseUrl: "https://sandbox.example.org/ferroehr/rest/openehr/v1",
      maxResponseBytes: 1024,
      maxRequestBytes: 512,
      adl2Templates: false,
      storedQueries: false,
    });
  });

  it.each([
    ["CDR_CONNECT_TIMEOUT_MS", "0", "whole number of milliseconds"],
    ["CDR_MAX_RESPONSE_BYTES", "-5", "whole number of octets"],
    ["CDR_MAX_REQUEST_BYTES", "4MiB", "whole number of octets"],
    [
      "CDR_ITS_REST_VERSION",
      "1.1",
      "CDR_ITS_REST_VERSION must be one of the ITS-REST releases the launcher supports: 1.0.2, 1.0.3, 1.1.0",
    ],
    ["CDR_ADL2_TEMPLATES", "yes", "must be true or false"],
    ["CDR_STORED_QUERIES", "1", "must be true or false"],
    [
      "CDR_PUBLIC_BASE_URL",
      "https://sandbox.example.org/x",
      "CDR_PUBLIC_BASE_URL must be the ITS-REST root",
    ],
  ])("refuses %s=%s", async (name, value, message) => {
    expect((await refusal({ ...basic, [name]: value })).message).toContain(message);
  });

  it("lists every form of the Basic credential a CDR could echo", async () => {
    const config = await loadCdrConfig(basic, passwordFile);
    const header = config.credential?.header() ?? "";
    expect(config.credential?.echoForms()).toEqual([
      header,
      header.slice("Basic ".length),
      `launcher:${PASSWORD}`,
      `launcher%3A${PASSWORD}`,
      PASSWORD,
    ]);
  });

  it("lists the password JSON-escaped and URL-encoded when those differ", () => {
    const password = 'p@ss"w/rd\\';
    const header = `Basic ${Buffer.from(`launcher:${password}`).toString("base64")}`;
    const forms = new CdrCredential(header, "CDR_PASSWORD_FILE").echoForms();
    expect(forms).toContain(password);
    expect(forms).toContain('p@ss\\"w/rd\\\\');
    expect(forms).toContain("p%40ss%22w%2Frd%5C");
  });
});

describe("cdrEndpointFlags", () => {
  it("is true unless set to false", () => {
    expect(cdrEndpointFlags({})).toEqual({ adl2Templates: true, storedQueries: true });
    expect(cdrEndpointFlags({ CDR_ADL2_TEMPLATES: "false", CDR_STORED_QUERIES: "false" })).toEqual({
      adl2Templates: false,
      storedQueries: false,
    });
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
    expect(Object.keys(await getCdrClient())).toEqual(["name", "get", "queryAql", "options"]);
  });

  it("names CDR_ITS_REST_VERSION through the version source, once per process", async () => {
    vi.stubEnv("CDR_BASE_URL", BASE);
    vi.stubEnv("CDR_AUTH", "none");
    vi.stubEnv("CDR_USERNAME", "");
    vi.stubEnv("CDR_PASSWORD_FILE", "");
    vi.stubEnv("CDR_ITS_REST_VERSION", "1.0.2");
    const { getCdrVersionSource } = await import("./runtime");
    const source = getCdrVersionSource();
    expect(getCdrVersionSource()).toBe(source);
    expect(await (await source)()).toBe("1.0.2");
  });
});
