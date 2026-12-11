// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { captureStderr } from "../../../tests/fixtures/log-capture";
import {
  CDR_AUTHORIZATION,
  createProxyHarness,
  type ProxyHarness,
} from "../../../tests/fixtures/proxy-harness";
import {
  createRemoteProxyHarness,
  REMOTE_PASSWORD,
  REMOTE_USER,
  type RemoteProxyHarness,
} from "../../../tests/fixtures/remote-proxy-harness";
import {
  basicAuthorization,
  STUB_CDR_PASSWORD,
  STUB_CDR_USERNAME,
  STUB_EHR,
} from "../../../tests/fixtures/stub-cdr";

// NOTE: reliability.md, Secrets and data: a log line carries request ids, client ids and status
// codes, never a token, a request body, a CDR response body or a CDR credential.

let harness: ProxyHarness;
let remote: RemoteProxyHarness;

beforeAll(async () => {
  [harness, remote] = await Promise.all([createProxyHarness(), createRemoteProxyHarness()]);
});
afterAll(() => Promise.all([harness.close(), remote.close()]));
afterEach(() => {
  vi.restoreAllMocks();
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const BODY_SECRET = "body-secret-4Fz9";
const HEADER_SECRET = "header-secret-Q2m7";
const CDR_BODY_SECRET = "cdr-body-secret-Lx81";
const CDR_FORMS = [
  CDR_AUTHORIZATION,
  CDR_AUTHORIZATION.slice("Basic ".length),
  `${STUB_CDR_USERNAME}:${STUB_CDR_PASSWORD}`,
  STUB_CDR_PASSWORD,
];
const REMOTE_AUTHORIZATION = basicAuthorization(REMOTE_USER, REMOTE_PASSWORD);
const REMOTE_FORMS = [
  REMOTE_AUTHORIZATION,
  REMOTE_AUTHORIZATION.slice("Basic ".length),
  `${REMOTE_USER}:${REMOTE_PASSWORD}`,
  REMOTE_PASSWORD,
];

function expectNone(text: string, secrets: readonly string[]) {
  for (const secret of secrets) expect(text).not.toContain(secret);
}

describe("the proxy's log line for a CDR failure", () => {
  it("logs a 504 with a request id, the client id and the status, and no token or credential", async () => {
    const token = await harness.token();
    const stderr = captureStderr();
    const response = await harness.call(
      "GET",
      `/ehr/${STUB_EHR.slow}/ehr_status`,
      { token, headers: { "X-Secret": HEADER_SECRET } },
      {},
      { requestTimeoutMs: 100 },
    );
    expect(response.status).toBe(504);
    const lines = stderr.lines();
    expect(lines).toEqual([
      {
        time: expect.any(Number),
        level: "error",
        msg: "the proxy could not relay the request to the CDR",
        event: "proxy.relay-failed",
        requestId: expect.stringMatching(UUID),
        clientId: "my-app",
        endpoint: "ehr-record",
        status: 504,
      },
    ]);
    expectNone(stderr.text(), [token, HEADER_SECRET, ...CDR_FORMS]);
  });

  it("logs a 502 for a write without its body, the CDR's answer or the credential it echoes", async () => {
    const path = `/ehr/${STUB_EHR.active}/composition`;
    harness.stub.answerNext(path, {
      status: 302,
      headers: { Location: `https://elsewhere.example.test/${STUB_CDR_PASSWORD}` },
      body: CDR_BODY_SECRET,
    });
    const token = await harness.token();
    const stderr = captureStderr();
    const response = await harness.call("POST", path, {
      token,
      headers: { "Content-Type": "application/json", "X-Secret": HEADER_SECRET },
      body: JSON.stringify({ note: BODY_SECRET }),
    });
    expect(response.status).toBe(502);
    expect(stderr.lines()).toMatchObject([
      { level: "error", event: "proxy.relay-failed", clientId: "my-app", status: 502 },
    ]);
    expectNone(stderr.text(), [
      token,
      BODY_SECRET,
      HEADER_SECRET,
      CDR_BODY_SECRET,
      "elsewhere.example.test",
      ...CDR_FORMS,
    ]);
  });

  it("gives each request its own id", async () => {
    const token = await harness.token();
    const stderr = captureStderr();
    for (let i = 0; i < 2; i += 1) {
      await harness.call(
        "GET",
        `/ehr/${STUB_EHR.slow}/ehr_status`,
        { token },
        {},
        { requestTimeoutMs: 100 },
      );
    }
    const ids = stderr.lines().map((line) => line["requestId"]);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("logs nothing for a request the CDR answers", async () => {
    const stderr = captureStderr();
    const response = await harness.call("GET", `/ehr/${STUB_EHR.active}/ehr_status`);
    expect(response.status).toBe(200);
    expect(stderr.text()).toBe("");
  });

  it("logs a refused token by its kind, without its client id or the token (ASVS 5.0 16.3.1)", async () => {
    const token = await harness.token({ aud: "https://elsewhere.example.test/openehr/rest/v1" });
    const stderr = captureStderr();
    const response = await harness.call("GET", `/ehr/${STUB_EHR.active}/ehr_status`, { token });
    expect(response.status).toBe(401);
    expect(stderr.lines()).toEqual([
      {
        time: expect.any(Number),
        level: "info",
        msg: "the proxy refused the request's access token or its scopes",
        event: "proxy.token-refused",
        requestId: expect.stringMatching(UUID),
        status: 401,
        reason: "invalid_token",
      },
    ]);
    expectNone(stderr.text(), [token, ...CDR_FORMS]);
  });

  it("logs a request with no token as no-token (RFC 6750 §3.1)", async () => {
    const stderr = captureStderr();
    const response = await harness.call("GET", `/ehr/${STUB_EHR.active}/ehr_status`, {
      token: null,
    });
    expect(response.status).toBe(401);
    expect(stderr.lines()).toMatchObject([
      { event: "proxy.token-refused", status: 401, reason: "no-token" },
    ]);
    expect(stderr.lines()[0]).not.toHaveProperty("clientId");
  });

  it("logs a scope refusal with the verified client id (ASVS 5.0 16.3.2)", async () => {
    const token = await harness.token({ scope: "user/template-*.r" });
    const stderr = captureStderr();
    const response = await harness.call("POST", `/ehr/${STUB_EHR.active}/composition`, {
      token,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: BODY_SECRET }),
    });
    expect(response.status).toBe(403);
    expect(stderr.lines()).toEqual([
      {
        time: expect.any(Number),
        level: "info",
        msg: "the proxy refused the request's access token or its scopes",
        event: "proxy.token-refused",
        requestId: expect.stringMatching(UUID),
        clientId: "my-app",
        status: 403,
        reason: "insufficient_scope",
      },
    ]);
    expectNone(stderr.text(), [token, BODY_SECRET, ...CDR_FORMS]);
  });

  it("names a remote CDR by its host alone, never the developer's credential (SSRF R16)", async () => {
    const path = `/ehr/${STUB_EHR.active}`;
    remote.remoteStub.answerNext(path, {
      status: 302,
      headers: { location: `https://elsewhere.example.org/${REMOTE_PASSWORD}` },
      body: CDR_BODY_SECRET,
    });
    const token = await remote.token();
    const stderr = captureStderr();
    const response = await remote.call("GET", path, { token });
    expect(response.status).toBe(502);
    const lines = stderr.lines();
    expect(lines).toMatchObject([
      { level: "error", event: "proxy.relay-failed", clientId: "my-app", status: 502 },
    ]);
    expect(lines[0]?.["remoteCdrHost"]).toBe(new URL(remote.remoteBase).host);
    expectNone(stderr.text(), [
      token,
      remote.sealedCredential,
      CDR_BODY_SECRET,
      "elsewhere.example.org",
      ...REMOTE_FORMS,
      ...CDR_FORMS,
    ]);
  });
});
