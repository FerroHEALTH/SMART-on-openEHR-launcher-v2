// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CDR_AUTHORIZATION,
  createProxyHarness,
  PROXY_BASE,
  type ProxyHarness,
} from "../../../tests/fixtures/proxy-harness";
import {
  STUB_CDR_PASSWORD,
  STUB_CDR_USERNAME,
  STUB_EHR,
  STUB_TEMPLATE,
} from "../../../tests/fixtures/stub-cdr";
import { serveProxy } from "./proxy";

let harness: ProxyHarness;

beforeAll(async () => {
  harness = await createProxyHarness();
});

afterAll(() => harness.close());

const EHR = `/ehr/${STUB_EHR.active}`;
const SECRET_FORMS = [
  CDR_AUTHORIZATION,
  CDR_AUTHORIZATION.slice("Basic ".length),
  `${STUB_CDR_USERNAME}:${STUB_CDR_PASSWORD}`,
  STUB_CDR_PASSWORD,
];

async function textOf(response: Response): Promise<string> {
  const headers = [...response.headers.entries()].map(([n, v]) => `${n}: ${v}`).join("\n");
  return `${headers}\n${await response.text()}`;
}

function expectNoCredential(text: string) {
  for (const form of SECRET_FORMS) expect(text).not.toContain(form);
}

describe("what the proxy relays of the CDR's answer", () => {
  const STATUS = `${EHR}/ehr_status`;

  it("marks a relayed answer nosniff, no-store and sandboxed (RFC 9110 §8.3)", async () => {
    const response = await harness.call("GET", EHR);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-security-policy")).toBe("sandbox");
  });

  it("removes the bare password a CDR echoes in a body", async () => {
    harness.stub.answerNext(STATUS, {
      status: 200,
      body: JSON.stringify({ note: `login failed for ${STUB_CDR_PASSWORD}` }),
      headers: { "Content-Type": "application/json" },
    });
    const text = await textOf(await harness.call("GET", STATUS));
    expectNoCredential(text);
    expect(text).toContain("[redacted]");
  });

  it("replaces a CDR 5xx body with problem JSON naming the status (RFC 9457 §3)", async () => {
    harness.stub.answerNext(STATUS, {
      status: 500,
      body: `{"trace":"at ${harness.cdrBase}/ehr"}`,
      headers: { "Content-Type": "application/json" },
    });
    const response = await harness.call("GET", STATUS);
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    const text = await response.text();
    expect(text).not.toContain(harness.cdrBase);
    expect(text).not.toContain("trace");
    expect(JSON.parse(text)).toMatchObject({ status: 500, title: "Internal Server Error" });
  });

  it("rewrites CDR_BASE_URL in a relayed body to the proxy base", async () => {
    harness.stub.answerNext(STATUS, {
      status: 200,
      body: JSON.stringify({ self: `${harness.cdrBase}/ehr/x` }),
      headers: { "Content-Type": "application/json" },
    });
    const text = await (await harness.call("GET", STATUS)).text();
    expect(text).not.toContain(harness.cdrBase);
    expect(text).toContain(`${PROXY_BASE}/ehr/x`);
  });

  it("answers 502 for a list read the CDR answers with a 2xx other than 200 (P7)", async () => {
    harness.stub.answerNext("/definition/template/adl1.4", {
      status: 206,
      body: JSON.stringify([{ template_id: STUB_TEMPLATE.problems }]),
      headers: { "Content-Type": "application/json" },
    });
    const token = await harness.token({ scope: "user/template-Vital%20signs.r" });
    const response = await harness.call("GET", "/definition/template/adl1.4", { token });
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain(STUB_TEMPLATE.problems);
  });

  it("answers 502 when the CDR breaks off a buffered answer", async () => {
    harness.stub.answerNext("/definition/template/adl1.4", {
      status: 200,
      breakAfter: '[{"template_id":',
    });
    const token = await harness.token({ scope: "user/template-*.r" });
    const response = await harness.call("GET", "/definition/template/adl1.4", { token });
    expect(response.status).toBe(502);
    expect(((await response.json()) as { detail: string }).detail).toContain("broke off");
  });
});

describe("request bodies", () => {
  it("answers a 2 MiB body with no token 401 before it reads the body (RFC 6750 §3.1)", async () => {
    const request = new Request(`${PROXY_BASE}${EHR}/composition`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: new Uint8Array(2 * 1024 * 1024),
    });
    const before = harness.stub.received.length;
    const response = await serveProxy(request, { kind: "plain" }, harness.context());
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(`Bearer realm="${PROXY_BASE}"`);
    expect(request.bodyUsed).toBe(false);
    expect(harness.stub.received.length).toBe(before);
  });
});
