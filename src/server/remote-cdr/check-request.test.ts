// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { BlockList } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  conformingCdr,
  type HttpsStub,
  STUB_HOST,
  startHttpsStub,
  testTlsIdentity,
} from "../../../tests/fixtures/https-stub";
import { testOrigin } from "../../../tests/fixtures/origin";
import { ip, remoteKeys, stubNetwork } from "../../../tests/fixtures/remote-cdr";
import { fixedClock } from "../clock";
import { type CheckContext, runCheckRequest } from "./check-request";
import type { RemoteCdrConfig } from "./config";
import { CREDENTIAL_COOKIE, openCredential } from "./credential";
import { resolveCdrChoice } from "./descriptor";
import { createRemoteAgent, createSocketBudget } from "./network";
import { createRateLimiter } from "./rate-limit";

const clock = fixedClock(1_800_000_000);
const ORIGIN = testOrigin("https://launch.example.org");
const BASIC = { kind: "basic", username: "demo", password: "pa55-word" } as const;

let stub: HttpsStub;
let cert: string;

beforeAll(async () => {
  const identity = testTlsIdentity();
  cert = identity.cert;
  stub = await startHttpsStub(identity, conformingCdr);
});
afterAll(() => stub.close());

async function context(
  mode: RemoteCdrConfig["mode"],
  overrides: Partial<CheckContext> = {},
): Promise<CheckContext & { keys: Awaited<ReturnType<typeof remoteKeys>> }> {
  const keys = await remoteKeys();
  return {
    keys,
    origin: ORIGIN,
    remote: {
      mode,
      credentialKeys: mode === "session" ? keys.credential : undefined,
      allowHosts: undefined,
      denyCidrs: new BlockList(),
      allowedPorts: new Set([443, stub.port]),
      maxResponseBytes: 1_048_576,
      checksPerMinute: 10,
      requestsPerMinute: 300,
      trustProxy: false,
    },
    sealing: keys.sealing,
    clock,
    policy: {
      ownHosts: ["launch.example.org"],
      allowHosts: undefined,
      allowedPorts: new Set([443, stub.port]),
    },
    agent: createRemoteAgent(stubNetwork(cert)),
    limiter: createRateLimiter(10, clock),
    budget: createSocketBudget(),
    ...overrides,
  };
}

const META = { origin: "https://launch.example.org", clientAddress: ip("203.0.113.9") };

function baseUrl() {
  return `https://${STUB_HOST}:${stub.port}/openehr/rest/v1`;
}

describe("runCheckRequest (docs/architecture.md 3.12)", () => {
  it("answers 404 while REMOTE_CDR_MODE is off (SSRF R1)", async () => {
    const outcome = await runCheckRequest(
      { baseUrl: baseUrl(), credential: { kind: "none" } },
      META,
      await context("off"),
    );
    expect(outcome.status).toBe(404);
    expect(stub.seen).toHaveLength(0);
  });

  it("answers 403 to a request from another origin (ASVS 5.0 3.5.1)", async () => {
    for (const origin of [undefined, "https://evil.example.org", "null"]) {
      const outcome = await runCheckRequest(
        { baseUrl: baseUrl(), credential: { kind: "none" } },
        { ...META, origin },
        await context("session"),
      );
      expect(outcome.status).toBe(403);
    }
  });

  it("answers 429 with Retry-After past the per-address limit (SSRF R15)", async () => {
    const ctx = await context("open", { limiter: createRateLimiter(1, clock) });
    const input = { baseUrl: "https://cdr.example.test/x", credential: { kind: "none" } } as const;
    expect((await runCheckRequest(input, META, ctx)).status).toBe(400);
    const limited = await runCheckRequest(input, META, ctx);
    expect(limited.status).toBe(429);
    expect(limited.retryAfterSeconds).toBeGreaterThan(0);
    expect(
      (await runCheckRequest(input, { ...META, clientAddress: ip("198.51.100.1") }, ctx)).status,
    ).toBe(400);
  });

  it("refuses a credential in open mode", async () => {
    const outcome = await runCheckRequest(
      { baseUrl: baseUrl(), credential: BASIC },
      META,
      await context("open"),
    );
    expect(outcome).toMatchObject({ status: 400, body: { outcome: "refused", rule: "mode" } });
  });

  it("refuses a URL rule before any connection (SSRF R3)", async () => {
    const before = stub.seen.length;
    const outcome = await runCheckRequest(
      { baseUrl: `http://${STUB_HOST}:${stub.port}/v1`, credential: { kind: "none" } },
      META,
      await context("open"),
    );
    expect(outcome).toMatchObject({ status: 400, body: { outcome: "refused", rule: "SSRF R3" } });
    expect(stub.seen.length).toBe(before);
  });

  it("answers a failed check with its step", async () => {
    const outcome = await runCheckRequest(
      { baseUrl: `https://${STUB_HOST}:${stub.port}/elsewhere/v1`, credential: { kind: "none" } },
      META,
      await context("open"),
    );
    expect(outcome).toMatchObject({ status: 200, body: { outcome: "failed", step: "options" } });
  });

  it("passes a CDR without a login, clears any credential cookie and seals the descriptor", async () => {
    const ctx = await context("open");
    const outcome = await runCheckRequest(
      { baseUrl: baseUrl(), credential: { kind: "none" } },
      META,
      ctx,
    );
    expect(outcome.setCookie).toBe(
      `${CREDENTIAL_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`,
    );
    if (!("outcome" in outcome.body) || outcome.body.outcome !== "passed")
      throw new Error("expected a pass");
    const target = await resolveCdrChoice(
      { kind: "remote", auth: "none", descriptor: outcome.body.descriptor },
      "open",
      ctx.keys.sealing,
      clock,
    );
    expect(target).toMatchObject({
      ok: true,
      value: { descriptor: { url: baseUrl(), fp: undefined } },
    });
  });

  it("passes a CDR with a login and seals the credential in a __Host- cookie (R1)", async () => {
    const ctx = await context("session");
    const outcome = await runCheckRequest({ baseUrl: baseUrl(), credential: BASIC }, META, ctx);
    expect(outcome.status).toBe(200);
    const cookie = outcome.setCookie ?? "";
    expect(cookie).toMatch(
      new RegExp(
        `^${CREDENTIAL_COOKIE}=[A-Za-z0-9._-]+; Path=/; Max-Age=28800; Secure; HttpOnly; SameSite=Lax$`,
      ),
    );
    const sealed = cookie.slice(CREDENTIAL_COOKIE.length + 1).split(";")[0] ?? "";
    expect(await openCredential(ctx.keys.credential, sealed, clock)).toMatchObject({
      ok: true,
      value: { credential: BASIC },
    });
    expect(JSON.stringify(outcome)).not.toContain(BASIC.password);
    expect(JSON.stringify(outcome)).not.toContain(
      Buffer.from(`demo:${BASIC.password}`).toString("base64"),
    );
  });
});
