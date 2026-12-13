// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { STUB_HOST, testTlsIdentity } from "../../../tests/fixtures/https-stub";
import e2eFixture from "../../../tests/fixtures/pickers-fixture.json";
import { STUB_BASE_PATH } from "../../../tests/fixtures/proxy-harness";
import {
  checkedCdr,
  ip,
  remoteContext,
  remoteKeys,
  remoteUrl,
  stubNetwork,
} from "../../../tests/fixtures/remote-cdr";
import {
  basicAuthorization,
  createStubCdr,
  STUB_EHR,
  type StubCdr,
} from "../../../tests/fixtures/stub-cdr";
import { createStubCdrServer } from "../../../tests/fixtures/stub-cdr-http";
import { ehrIdSchema } from "../../lib/launch/ids";
import { type CdrClient, createCdrClient } from "../cdr/client";
import type { CdrConfig } from "../cdr/config";
import { fixedClock } from "../clock";
import { launchFixtureSchema } from "../fixture/schema";
import type { RemoteContext } from "../remote-cdr/context";
import { CREDENTIAL_COOKIE } from "../remote-cdr/credential";
import { createAddressLimiter, createRateLimiter } from "../remote-cdr/rate-limit";
import { checkEhr, listEhrs, REMOTE_DISCOVERY_LIMIT } from "./ehrs";
import { CONFIGURED_PICKER_READS_PER_MINUTE } from "./rate-limit";
import { remoteStepDirectory } from "./remote";
import { type PickerSourceContext, pickerSource } from "./source";

const clock = fixedClock(1_800_000_000);
const fixture = launchFixtureSchema.parse(e2eFixture);
const PASSWORD = "remote-picker-pw";

let stub: StubCdr;
let close: () => Promise<void>;
let keys: Awaited<ReturnType<typeof remoteKeys>>;
let remote: RemoteContext;
let checked: Awaited<ReturnType<typeof checkedCdr>>;

beforeAll(async () => {
  const identity = testTlsIdentity();
  stub = createStubCdr(basicAuthorization("picker", PASSWORD), STUB_BASE_PATH);
  const server = createStubCdrServer(stub, STUB_BASE_PATH, () => false, identity);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  close = () =>
    new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  keys = await remoteKeys();
  remote = remoteContext(keys.credential, clock, { network: stubNetwork(identity.cert) });
  checked = await checkedCdr(
    keys,
    remoteUrl(`https://${STUB_HOST}:${port}${STUB_BASE_PATH}`, [port]),
    { kind: "basic", username: "picker", password: PASSWORD },
    clock,
  );
});
afterAll(async () => {
  remote.agent.destroy();
  await close();
});

const configured = async (): Promise<CdrClient> => {
  throw new Error("the configured CDR must not be read for a remote CDR");
};

function context(overrides: Partial<PickerSourceContext> = {}): PickerSourceContext {
  return {
    configured,
    fixture: async () => fixture,
    remote,
    sealing: keys.sealing,
    clock,
    cookieHeader: `${CREDENTIAL_COOKIE}=${checked.sealedCredential ?? ""}`,
    request: { origin: undefined, fetchSite: "same-origin", clientAddress: ip("203.0.113.9") },
    launcherOrigin: "https://launch.example.org",
    limiter: createRateLimiter(300, clock),
    configuredLimiter: createAddressLimiter(CONFIGURED_PICKER_READS_PER_MINUTE, clock),
    ...overrides,
  };
}

const ACTIVE = ehrIdSchema.parse(STUB_EHR.active);
const CONFIG: CdrConfig = {
  baseUrl: "https://cdr.example.test/v1",
  credential: null,
  requestTimeoutMs: 1000,
  connectTimeoutMs: 1000,
  publicBaseUrl: null,
  maxResponseBytes: 1024,
  maxRequestBytes: 1024,
  adl2Templates: true,
  storedQueries: true,
};

const choice = () => ({
  cdr: { kind: "remote", auth: "basic", descriptor: checked.descriptor } as const,
});

describe("pickerSource (docs/architecture.md 3.12)", () => {
  it("reads the configured CDR when the form names none", async () => {
    const client = createCdrClient(CONFIG, () => Promise.reject(new Error("not called")));
    const source = await pickerSource({}, context({ configured: async () => client }));
    expect(source).toMatchObject({ ok: true, value: { client, remote: undefined } });
  });

  it.each([
    ["a foreign Origin", { origin: "https://evil.example.org", fetchSite: "cross-site" }],
    ["no Origin from another site", { origin: undefined, fetchSite: "cross-site" }],
    ["no Origin and no fetch metadata", { origin: undefined, fetchSite: undefined }],
  ])("refuses a remote read with %s and reads nothing (S3)", async (_name, headers) => {
    const before = stub.received.length;
    const source = await pickerSource(
      choice(),
      context({ request: { ...headers, clientAddress: ip("203.0.113.9") } }),
    );
    expect(source).toEqual({
      ok: false,
      error: {
        kind: "remote-cdr",
        message: "The CDR in the launch form is read for the launch form's own page only.",
      },
    });
    expect(stub.received.length).toBe(before);
  });

  it("takes a remote read with the launcher's own Origin", async () => {
    const source = await pickerSource(
      choice(),
      context({
        request: {
          origin: "https://launch.example.org",
          fetchSite: undefined,
          clientAddress: ip("198.51.100.20"),
        },
      }),
    );
    expect(source.ok).toBe(true);
  });

  it("refuses a remote read past the per-address limit (SSRF R15, S3)", async () => {
    const limiter = createRateLimiter(1, clock);
    expect((await pickerSource(choice(), context({ limiter }))).ok).toBe(true);
    const second = await pickerSource(choice(), context({ limiter }));
    expect(second).toMatchObject({
      ok: false,
      error: { kind: "rate-limited", retryAfterSeconds: 60 },
    });
    expect(second.ok ? "" : second.error.message).toContain("Too many reads");
  });

  it("counts a remote read against the remote limiter only", async () => {
    const configuredLimiter = createAddressLimiter(1, clock);
    expect((await pickerSource(choice(), context({ configuredLimiter }))).ok).toBe(true);
    expect((await pickerSource(choice(), context({ configuredLimiter }))).ok).toBe(true);
  });

  // NOTE: no specification governs this: our own design (#248, R24).
  describe("the rate limit of configured-CDR reads", () => {
    const client = createCdrClient(CONFIG, () => Promise.reject(new Error("not called")));
    const local = (limit: number, at = clock) =>
      context({
        configured: async () => client,
        configuredLimiter: createAddressLimiter(limit, at),
        limiter: createRateLimiter(1, at),
      });

    it("allows 600 reads a minute per client address", () => {
      expect(CONFIGURED_PICKER_READS_PER_MINUTE).toBe(600);
    });

    it("reads the configured CDR up to the limit, then refuses with the seconds to wait", async () => {
      const ctx = local(2);
      expect((await pickerSource({}, ctx)).ok).toBe(true);
      expect((await pickerSource({}, ctx)).ok).toBe(true);
      expect(await pickerSource({}, ctx)).toEqual({
        ok: false,
        error: {
          kind: "rate-limited",
          message: "Too many reads of the CDR from this address; try again in 60 s.",
          retryAfterSeconds: 60,
        },
      });
    });

    it("never asks for the configured client once the limit refuses", async () => {
      let asked = 0;
      const ctx = {
        ...local(1),
        configured: async () => {
          asked += 1;
          return client;
        },
      };
      await pickerSource({}, ctx);
      await pickerSource({}, ctx);
      expect(asked).toBe(1);
    });

    it("counts each client address apart", async () => {
      const ctx = local(1);
      expect((await pickerSource({}, ctx)).ok).toBe(true);
      const other = {
        ...ctx,
        request: { ...ctx.request, clientAddress: ip("198.51.100.7") },
      };
      expect((await pickerSource({}, other)).ok).toBe(true);
      expect((await pickerSource({}, ctx)).ok).toBe(false);
    });

    it("counts a configured read whatever its origin headers, which a script can spoof", async () => {
      const ctx = local(1);
      const spoofed = {
        ...ctx,
        request: { ...ctx.request, origin: "https://launch.example.org", fetchSite: "same-origin" },
      };
      expect((await pickerSource({}, spoofed)).ok).toBe(true);
      expect((await pickerSource({}, spoofed)).ok).toBe(false);
    });

    it("does not spend the remote limit on a configured read", async () => {
      const ctx = local(5);
      await pickerSource({}, ctx);
      await pickerSource({}, ctx);
      expect((await pickerSource(choice(), ctx)).ok).toBe(true);
    });
  });

  it("lists a remote CDR's EHRs by AQL alone, without EHR_STATUS and without fixture patients", async () => {
    const source = await pickerSource(choice(), context());
    if (!source.ok) throw new Error(source.error.message);
    expect(source.value.fixture.patients).toEqual([]);
    const before = stub.received.length;
    const list = await listEhrs(source.value.client, source.value.fixture, clock, {
      discoveryLimit: REMOTE_DISCOVERY_LIMIT,
    });
    expect(list.ok).toBe(true);
    const paths = stub.received.slice(before).map((request) => request.path);
    expect(paths.every((path) => !path.endsWith("/ehr_status"))).toBe(true);
    expect(stub.received.at(-1)?.headers["authorization"]).toBe(
      basicAuthorization("picker", PASSWORD),
    );
  });

  it("checks a typed ehr_id on a remote CDR without reading EHR_STATUS", async () => {
    const source = await pickerSource(choice(), context());
    if (!source.ok) throw new Error(source.error.message);
    const before = stub.received.length;
    const result = await checkEhr(source.value.client, source.value.fixture, ACTIVE, clock, {
      discoveryLimit: REMOTE_DISCOVERY_LIMIT,
    });
    expect(result).toMatchObject({
      ok: true,
      ehr: { state: { kind: "present", isQueryable: null } },
    });
    expect(stub.received.slice(before).map((request) => request.path)).toEqual([
      `/ehr/${STUB_EHR.active}`,
    ]);
  });

  it.each([
    ["REMOTE_CDR_MODE is off", { remote: undefined }, "REMOTE_CDR_MODE is off"],
    ["no credential cookie", { cookieHeader: null }, "no CDR credential"],
    ["another browser's cookie", { cookieHeader: `${CREDENTIAL_COOKIE}=x.y.z` }, "refused"],
  ])("answers a remote-cdr problem for %s", async (_name, overrides, words) => {
    const source = await pickerSource(choice(), context(overrides));
    expect(source).toMatchObject({
      ok: false,
      error: { kind: "remote-cdr", message: expect.stringContaining(words) },
    });
  });

  it("refuses a redirect of a remote CDR and names its origin (SSRF R11)", async () => {
    const source = await pickerSource(choice(), context());
    if (!source.ok) throw new Error(source.error.message);
    stub.answerNext(`/ehr/${STUB_EHR.active}`, {
      status: 301,
      headers: { location: "http://169.254.169.254/" },
    });
    const result = await checkEhr(source.value.client, source.value.fixture, ACTIVE, clock, {
      discoveryLimit: REMOTE_DISCOVERY_LIMIT,
    });
    expect(result).toMatchObject({
      ok: false,
      problem: { message: expect.stringContaining("(SSRF R11)") },
    });
  });

  it("names the remote CDR by its host in a problem, never the configured CDR's variables", async () => {
    const source = await pickerSource(choice(), context());
    if (!source.ok) throw new Error(source.error.message);
    stub.answerNext(`/ehr/${STUB_EHR.active}`, { status: 500 });
    const result = await checkEhr(source.value.client, source.value.fixture, ACTIVE, clock, {
      discoveryLimit: REMOTE_DISCOVERY_LIMIT,
    });
    const host = new URL(source.value.remote?.baseUrl ?? "").host;
    expect(result).toMatchObject({
      ok: false,
      problem: {
        message: `The CDR at ${host} answered 500 to GET /ehr/${ACTIVE}, where ITS-REST defines 200.`,
      },
    });
  });

  it("serves the step pages from the remote CDR: the fixture's practitioners, no fixture patients", async () => {
    const source = await pickerSource(choice(), context());
    if (!source.ok || source.value.remote === undefined) throw new Error("expected a remote CDR");
    const directory = remoteStepDirectory(source.value.remote, async () => fixture, clock);
    expect((await directory.practitioners()).length).toBe(fixture.practitioners.length);
    expect(await directory.patients()).toEqual([]);
    const before = stub.received.length;
    expect((await directory.ehrs([])).ok).toBe(true);
    expect((await directory.ehrs([ACTIVE])).ok).toBe(true);
    expect((await directory.checkEhr(ACTIVE)).ok).toBe(true);
    expect((await directory.episodes(ACTIVE)).ok).toBe(true);
    const paths = stub.received.slice(before).map((request) => request.path);
    expect(paths.some((path) => path.endsWith("/ehr_status"))).toBe(false);
    const missing = await directory.checkEhr(ehrIdSchema.parse(STUB_EHR.missing));
    const host = new URL(source.value.remote.baseUrl).host;
    expect(missing).toMatchObject({
      ok: false,
      problem: {
        message: expect.stringContaining(
          `The CDR at ${host} holds no EHR with ehr_id ${STUB_EHR.missing}`,
        ),
      },
    });
  });
});
