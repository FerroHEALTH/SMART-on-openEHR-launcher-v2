// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Agent as HttpsAgent } from "node:https";
import { BlockList } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  conformingCdr,
  type HttpsStub,
  startHttpsStub,
  testTlsIdentity,
} from "../../../tests/fixtures/https-stub";
import { ConfigError } from "../config/config-error";
import { createRemoteAgent, publicNetwork, REMOTE_LIMITS } from "../remote-cdr/network";
import { createCdrClient } from "./client";
import { type CdrConfig, loadCdrConfig } from "./config";
import { transportFetch } from "./fetch";
import { CdrTransportError, sendToCdr } from "./transport";

const PASSWORD = "s3cret-cdr-password";
const basic = (url: string) => ({
  CDR_BASE_URL: url,
  CDR_AUTH: "basic",
  CDR_USERNAME: "launcher",
  CDR_PASSWORD: PASSWORD,
});
const HTTPS_BASE = "https://cdr.example.org/rest/openehr/v1";

// NOTE: no specification governs this: our own design. Each identity is its own test CA: a
// throwaway self-signed certificate that no default trust store holds.
const identity = testTlsIdentity("localhost");
const stranger = testTlsIdentity("stranger.example.test");
const PRIVATE_KEY_LINE = identity.key.split("\n")[1] ?? "";

const files = (contents: Readonly<Record<string, string>>) => (path: string) => {
  const text = contents[path];
  return text === undefined ? Promise.reject(new Error(`ENOENT: ${path}`)) : Promise.resolve(text);
};
const disk = files({
  "/ca.pem": identity.cert,
  "/stranger.pem": stranger.cert,
  "/bundle.pem": `${stranger.cert}\n${identity.cert}`,
  "/empty.pem": "\n",
  "/key.pem": `${identity.cert}${identity.key}`,
  "/notes.pem": `trust this one\n${identity.cert}`,
  "/broken.pem":
    "-----BEGIN CERTIFICATE-----\nbm90IGEgY2VydGlmaWNhdGU=\n-----END CERTIFICATE-----\n",
});

async function refusal(env: Record<string, string>): Promise<string> {
  const error = await loadCdrConfig(env, disk).then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConfigError);
  const message = error instanceof ConfigError ? error.message : "";
  expect(message).not.toContain(PASSWORD);
  expect(message).not.toContain(PRIVATE_KEY_LINE);
  return message;
}

describe("a Basic login over plaintext (RFC 7617 §4; RFC 9700 §2.6)", () => {
  it.each([
    ["a public host name", "http://cdr.example.org/rest/openehr/v1", "cdr.example.org"],
    ["a private address", "http://10.0.0.5:8080/rest/openehr/v1", "10.0.0.5"],
    ["an IPv4-mapped loopback address", "http://[::ffff:127.0.0.1]/v1", "[::ffff:7f00:1]"],
    ["a dotted localhost name", "http://cdr.localhost/v1", "cdr.localhost"],
  ])("refuses CDR_AUTH=basic with an http base URL on %s", async (_, url, host) => {
    expect(await refusal(basic(url))).toBe(
      `CDR configuration refused: CDR_BASE_URL uses http with CDR_AUTH=basic, which sends the CDR password in cleartext to ${host}: use https, or a loopback host or a single-label service name (RFC 7617 section 4)`,
    );
  });

  it.each([
    ["localhost", "http://localhost:8080/ehrbase/rest/openehr/v1"],
    ["an IPv4 loopback address", "http://127.0.0.1:8080/rest/openehr/v1"],
    ["the IPv6 loopback address", "http://[::1]:8080/rest/openehr/v1"],
    ["a Compose service name", "http://ferroehr:8080/ferroehr/rest/openehr/v1"],
    ["https on any host", HTTPS_BASE],
  ])("takes CDR_AUTH=basic with %s", async (_, url) => {
    const config = await loadCdrConfig(basic(url), disk);
    expect(config.credential?.header()).toMatch(/^Basic /);
  });

  it("takes CDR_AUTH=none with an http base URL on any host", async () => {
    const config = await loadCdrConfig(
      { CDR_BASE_URL: "http://cdr.example.org/rest/openehr/v1", CDR_AUTH: "none" },
      disk,
    );
    expect(config.credential).toBeNull();
  });
});

describe("CDR_CA_FILE", () => {
  it.each([
    ["/missing.pem", "CDR_CA_FILE names /missing.pem, which cannot be read"],
    ["/empty.pem", "CDR_CA_FILE names /empty.pem, which holds no PEM certificate"],
    [
      "/key.pem",
      "CDR_CA_FILE names /key.pem, which holds a PRIVATE KEY block; keep only CERTIFICATE blocks",
    ],
    [
      "/notes.pem",
      "CDR_CA_FILE names /notes.pem, which holds text outside its PEM blocks; keep only CERTIFICATE blocks",
    ],
    [
      "/broken.pem",
      "CDR_CA_FILE names /broken.pem, which holds a certificate that does not parse (block 1)",
    ],
  ])("refuses %s", async (path, problem) => {
    expect(await refusal({ ...basic(HTTPS_BASE), CDR_CA_FILE: path })).toBe(
      `CDR configuration refused: ${problem}`,
    );
  });

  it("refuses a CA file beside an http base URL, where no certificate is checked", async () => {
    expect(
      await refusal({
        CDR_BASE_URL: "http://ferroehr:8080/rest/openehr/v1",
        CDR_AUTH: "none",
        CDR_CA_FILE: "/ca.pem",
      }),
    ).toBe(
      "CDR configuration refused: CDR_CA_FILE is set, but CDR_BASE_URL uses http, so no certificate is checked: use https or unset CDR_CA_FILE",
    );
  });

  it("leaves the agent unset without it, so Node's own agent connects", async () => {
    expect((await loadCdrConfig(basic(HTTPS_BASE), disk)).agent).toBeUndefined();
  });

  it("adds every certificate of the bundle to Node's default trust store", async () => {
    const config = await loadCdrConfig({ ...basic(HTTPS_BASE), CDR_CA_FILE: "/bundle.pem" }, disk);
    const agent = config.agent;
    expect(agent).toBeInstanceOf(HttpsAgent);
    const ca = agent instanceof HttpsAgent ? agent.options.ca : undefined;
    expect(Array.isArray(ca) ? ca.slice(-2) : ca).toEqual([
      stranger.cert.trim(),
      identity.cert.trim(),
    ]);
    expect(agent instanceof HttpsAgent && agent.options.rejectUnauthorized).toBe(true);
  });
});

describe("CDR_ITS_REST_VERSION", () => {
  it.each(["1.0.2", "1.0.3", "1.1.0"])("takes %s", async (version) => {
    const config = await loadCdrConfig(
      { ...basic(HTTPS_BASE), CDR_ITS_REST_VERSION: version },
      disk,
    );
    expect(config.itsRestVersion).toBe(version);
  });

  it("is unset when the variable is empty, so the launcher asks the CDR", async () => {
    const config = await loadCdrConfig({ ...basic(HTTPS_BASE), CDR_ITS_REST_VERSION: "" }, disk);
    expect(config.itsRestVersion).toBeUndefined();
  });

  it.each(["1.1", "v1.1.0", " 1.1.0", "1.0.0", "2.0.0"])("refuses %j", async (version) => {
    expect(await refusal({ ...basic(HTTPS_BASE), CDR_ITS_REST_VERSION: version })).toBe(
      "CDR configuration refused: CDR_ITS_REST_VERSION must be one of the ITS-REST releases the launcher supports: 1.0.2, 1.0.3, 1.1.0",
    );
  });
});

describe("a configured CDR on a private CA", () => {
  let stub: HttpsStub;
  let base: string;

  beforeAll(async () => {
    stub = await startHttpsStub(identity, conformingCdr);
    base = `https://localhost:${stub.port}/openehr/rest/v1`;
  });

  afterAll(() => stub.close());

  const configWith = (caFile?: string): Promise<CdrConfig> =>
    loadCdrConfig(
      {
        CDR_BASE_URL: base,
        CDR_AUTH: "none",
        ...(caFile === undefined ? {} : { CDR_CA_FILE: caFile }),
      },
      disk,
    );
  const options = async (config: CdrConfig) =>
    sendToCdr({ method: "OPTIONS", url: new URL(`${base}/`), headers: {} }, config);

  it("reaches it through the proxy's transport when CDR_CA_FILE names its CA", async () => {
    const reply = await options(await configWith("/ca.pem"));
    reply.body.resume();
    expect(reply.status).toBe(200);
  });

  it("reaches it through the pickers' client when CDR_CA_FILE names its CA", async () => {
    const config = await configWith("/bundle.pem");
    const answer = await createCdrClient(config, transportFetch(config)).options();
    expect(answer).toMatchObject({ kind: "json", body: { restapi_specs_version: "1.1.0" } });
  });

  it.each([
    ["no CA file", undefined],
    ["a CA file that holds another CA", "/stranger.pem"],
  ])("refuses its certificate with %s", async (_, caFile) => {
    const error = await options(await configWith(caFile)).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(CdrTransportError);
    expect(error).toMatchObject({ kind: "unreachable" });
  });
});

describe("a CDR a developer names, signed by the CDR_CA_FILE CA (SSRF R10)", () => {
  let stub: HttpsStub;

  beforeAll(async () => {
    stub = await startHttpsStub(identity, conformingCdr);
  });

  afterAll(() => stub.close());

  it("is refused, because CDR_CA_FILE trusts the configured CDR alone", async () => {
    const configured = await loadCdrConfig({ ...basic(HTTPS_BASE), CDR_CA_FILE: "/ca.pem" }, disk);
    expect(configured.agent).toBeDefined();
    const agent = createRemoteAgent({
      ...publicNetwork(new BlockList()),
      resolve: () => Promise.resolve([{ address: "127.0.0.1", family: 4 }]),
      addressAllowed: () => true,
    });
    const error = await sendToCdr(
      {
        method: "OPTIONS",
        url: new URL(`https://localhost:${stub.port}/openehr/rest/v1/`),
        headers: {},
      },
      { ...REMOTE_LIMITS, agent },
    ).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(CdrTransportError);
    expect(error).toMatchObject({ kind: "unreachable" });
  });
});
