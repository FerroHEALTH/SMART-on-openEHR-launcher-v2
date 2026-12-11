// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { Duplex } from "node:stream";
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
  STUB_COMPOSITION,
  STUB_EHR,
  STUB_TEMPLATE,
} from "../../../tests/fixtures/stub-cdr";
import { CdrCredential } from "../cdr/config";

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

describe("the proxy swaps the credential and forwards only the ITS-REST headers", () => {
  it("sends the launcher's credential in place of the app's token, and no other credential", async () => {
    const token = await harness.token();
    await harness.call("GET", EHR, {
      token,
      headers: {
        Cookie: "session=app",
        "Proxy-Authorization": "Basic eDp5",
        "X-Forwarded-For": "203.0.113.9",
        Connection: "keep-alive, X-Secret",
        "X-Secret": "app-secret",
        "openehr-version": 'lifecycle_state.code_string="532"',
        Prefer: "return=minimal",
        "If-Match": 'W/"x"',
      },
    });
    const sent = harness.stub.received.at(-1)?.headers ?? {};
    expect(sent["authorization"]).toBe(CDR_AUTHORIZATION);
    expect(JSON.stringify(sent)).not.toContain(token);
    for (const name of ["cookie", "proxy-authorization", "x-forwarded-for", "x-secret"]) {
      expect(sent[name]).toBeUndefined();
    }
    expect(sent["openehr-version"]).toBe('lifecycle_state.code_string="532"');
    expect(sent["prefer"]).toBe("return=minimal");
    expect(sent["if-match"]).toBe('W/"x"');
  });

  it("relays ETag and drops Set-Cookie and the CDR's own WWW-Authenticate (RFC 9110 §7.6.1)", async () => {
    const response = await harness.call("GET", EHR);
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBe(`W/"${STUB_EHR.active}"`);
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(response.headers.get("www-authenticate")).toBeNull();
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-expose-headers")).toContain("ETag");
  });

  it("forwards the query string unchanged, a raw + included (P3)", async () => {
    const token = await harness.token({ scope: "user/aql-*.s" });
    await harness.call("GET", "/query/aql?q=SELECT+e%2Fehr_id&fetch=1", { token });
    expect(harness.stub.received.at(-1)?.search).toBe("?q=SELECT+e%2Fehr_id&fetch=1");
  });

  it("forwards HEAD as GET (RFC 9110 §9.3.2)", async () => {
    await harness.call("HEAD", EHR);
    expect(harness.stub.received.at(-1)?.method).toBe("GET");
  });
});

describe("no answer echoes the CDR credential", () => {
  it("removes the credential a CDR echoes in a body and a header", async () => {
    const response = await harness.call("GET", `/ehr/${STUB_EHR.echo}/ehr_status`);
    expect(response.status).toBe(200);
    const text = await textOf(response);
    expectNoCredential(text);
    expect(text).toContain("[redacted]");
  });

  it("never names the credential in a refusal or a gateway error", async () => {
    const answers = [
      await harness.call("GET", EHR, { token: null }),
      await harness.call(
        "GET",
        EHR,
        {},
        {},
        { credential: new CdrCredential("Basic d3Jvbmc6eA==", "CDR_PASSWORD_FILE") },
      ),
      await harness.call("GET", `/ehr/${STUB_EHR.redirect}/ehr_status`),
    ];
    for (const response of answers) expectNoCredential(await textOf(response));
  });
});

describe("the proxy rewrites the CDR's URLs to its own base", () => {
  it("rewrites a path-absolute Location on create (ITS-REST 1.1.0, Location)", async () => {
    const response = await harness.call("POST", `${EHR}/composition`, {
      headers: { "Content-Type": "application/json", "openehr-template-id": STUB_TEMPLATE.vitals },
      body: "{}",
    });
    expect(response.status).toBe(201);
    expect(response.headers.get("location")).toMatch(
      new RegExp(`^${PROXY_BASE}/ehr/${STUB_EHR.active}/composition/`),
    );
  });

  it("rewrites meta._href of an AQL result (ITS-REST 1.1.0, ResultSetMetadata)", async () => {
    const token = await harness.token({ scope: "user/aql-*.s" });
    const response = await harness.call("GET", "/query/aql?q=SELECT%201", { token });
    const body: { meta: { _href: string } } = await response.json();
    expect(body.meta._href).toBe(`${PROXY_BASE}/query/aql?q=SELECT%201`);
  });

  it("rewrites a Location under CDR_PUBLIC_BASE_URL", async () => {
    const publicBase = "https://sandbox.example.org/ferroehr/rest/openehr/v1";
    const other = await createProxyHarness(publicBase);
    try {
      const response = await other.call(
        "POST",
        `${EHR}/composition`,
        { headers: { "openehr-template-id": STUB_TEMPLATE.vitals }, body: "{}" },
        {},
        { publicBaseUrl: publicBase },
      );
      expect(response.headers.get("location")).toMatch(new RegExp(`^${PROXY_BASE}/ehr/`));
      const unset = await other.call("POST", `${EHR}/composition`, {
        headers: { "openehr-template-id": STUB_TEMPLATE.vitals },
        body: "{}",
      });
      expect(unset.headers.get("location")).toBeNull();
    } finally {
      await other.close();
    }
  });
});

describe("P7: lists are filtered to what the scopes cover", () => {
  it("leaves out the templates no scope covers", async () => {
    const token = await harness.token({ scope: "user/template-Vital%20signs.r" });
    const response = await harness.call("GET", "/definition/template/adl1.4", { token });
    const list: { template_id: string }[] = await response.json();
    expect(list.map((entry) => entry.template_id)).toEqual([STUB_TEMPLATE.vitals]);
  });

  it("leaves out the stored queries no scope covers", async () => {
    const token = await harness.token({ scope: "user/aql-org.example::problems.r" });
    const response = await harness.call("GET", "/definition/query/org.example", { token });
    const list: { name: string }[] = await response.json();
    expect(list.map((entry) => entry.name)).toEqual(["org.example::problems"]);
  });
});

describe("the proxy is not an open proxy", () => {
  it.each([
    ["encoded dot segments", "/ehr/%2e%2e/%2e%2e/%2e%2e/%2e%2e/admin"],
    ["an encoded dot segment with a slash", `/ehr/..%2Fadmin`],
    ["an empty segment", "/ehr//ehr_status"],
    ["a trailing slash", `${EHR}/`],
    ["a path outside ITS-REST", "/fhir/Patient"],
    ["a CDR control path", "/__control/fail-next"],
    ["a backslash", "/ehr/a%5C..%5Cadmin"],
    ["an encoded slash inside a segment", "/ehr/E%2Fcomposition%2FUID"],
    ["a path parameter after a resource", "/query/aql;x::y"],
    ["a dot segment with a path parameter", "/query/..;/..;"],
    ["a dot segment with a path parameter below definition", "/definition/query/..;/..;"],
  ])("answers %s with 404 and forwards nothing", async (_, path) => {
    const before = harness.stub.received.length;
    const response = await harness.call("GET", path);
    expect(response.status).toBe(404);
    expect(harness.stub.received.length).toBe(before);
  });

  it("forwards the canonical encoding of the decoded segments, never the bytes as sent", async () => {
    const token = await harness.token({ scope: "user/template-*.r" });
    await harness.call("GET", "/definition/template/adl1.4/Vital%20sign%73", { token });
    expect(harness.stub.received.at(-1)?.path).toBe("/definition/template/adl1.4/Vital%20signs");
  });

  it("answers a path that only starts like the base with 404", async () => {
    const response = await harness.call("GET", "/ehr", { prefix: "/openehr/rest/v1x" });
    expect(response.status).toBe(404);
  });

  it("follows no redirect and answers 502 for one outside the base", async () => {
    const response = await harness.call("GET", `/ehr/${STUB_EHR.redirect}/ehr_status`);
    expect(response.status).toBe(502);
    expect(response.headers.get("content-type")).toBe("application/problem+json");
    expect(response.headers.get("location")).toBeNull();
  });

  it("answers the CDR's 401 with 502, never as the app's 401 (docs/architecture.md section 3.9)", async () => {
    const response = await harness.call(
      "GET",
      EHR,
      {},
      {},
      { credential: new CdrCredential("Basic d3Jvbmc6eA==", "CDR_PASSWORD_FILE") },
    );
    expect(response.status).toBe(502);
    expect(response.headers.get("www-authenticate")).toBeNull();
    const body: { detail: string } = await response.json();
    expect(body.detail).toContain("launcher's own credential");
  });
});

describe("timeouts and limits (RFC 9110 §15.6.3, §15.6.5)", () => {
  it("answers 504 past the request timeout", async () => {
    const response = await harness.call(
      "GET",
      `/ehr/${STUB_EHR.slow}/ehr_status`,
      {},
      {},
      { requestTimeoutMs: 100 },
    );
    expect(response.status).toBe(504);
    const body: { status: number; detail: string } = await response.json();
    expect(body).toMatchObject({ status: 504, title: "Gateway Timeout" });
    expect(body.detail).toContain("CDR_REQUEST_TIMEOUT_MS");
  });

  it("answers 504 past the connect timeout", async () => {
    const never = () =>
      new Duplex({
        read() {},
        write(_chunk, _encoding, callback) {
          callback();
        },
      });
    const response = await harness.call(
      "GET",
      EHR,
      {},
      { createConnection: never },
      { connectTimeoutMs: 50 },
    );
    expect(response.status).toBe(504);
    expect(((await response.json()) as { detail: string }).detail).toContain(
      "CDR_CONNECT_TIMEOUT_MS",
    );
  });

  it("answers 502 when the CDR cannot be reached", async () => {
    const response = await harness.call(
      "GET",
      EHR,
      {},
      {},
      { baseUrl: "http://127.0.0.1:1/rest/openehr/v1" },
    );
    expect(response.status).toBe(502);
  });

  it("answers 502 for a buffered answer over CDR_MAX_RESPONSE_BYTES", async () => {
    const token = await harness.token({ scope: "user/template-*.r" });
    const response = await harness.call(
      "GET",
      "/definition/template/adl1.4",
      { token },
      {},
      { maxResponseBytes: 16 },
    );
    expect(response.status).toBe(502);
  });

  it("breaks off a streamed answer over CDR_MAX_RESPONSE_BYTES", async () => {
    const response = await harness.call(
      "GET",
      `${EHR}/directory`,
      {},
      {},
      { maxResponseBytes: 16 },
    );
    await expect(response.text()).rejects.toThrow();
  });

  it("answers 413 for a request body over CDR_MAX_REQUEST_BYTES (RFC 9110 §15.5.14)", async () => {
    const response = await harness.call(
      "POST",
      `${EHR}/composition`,
      { body: "x".repeat(64) },
      {},
      { maxRequestBytes: 16 },
    );
    expect(response.status).toBe(413);
  });
});

describe("methods and CORS", () => {
  it("answers a method the resource lacks with 405 and its Allow (RFC 9110 §15.5.6)", async () => {
    const response = await harness.call("DELETE", "/ehr");
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD, POST, OPTIONS");
  });

  it("answers PATCH with 501 (RFC 9110 §15.6.2)", async () => {
    expect((await harness.call("PATCH", EHR)).status).toBe(501);
  });

  it("answers a CORS preflight itself, without a token, and forwards nothing", async () => {
    const before = harness.stub.received.length;
    const response = await harness.call("OPTIONS", `${EHR}/composition`, {
      token: null,
      headers: { Origin: "https://app.example.test", "Access-Control-Request-Method": "POST" },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")).toContain("Authorization");
    expect(harness.stub.received.length).toBe(before);
  });

  it("forwards OPTIONS / for any valid token (P5), and refuses it without one", async () => {
    const token = await harness.token({ scope: "user/aql-*.s" });
    expect((await harness.call("OPTIONS", "/", { token })).status).toBe(200);
    expect((await harness.call("OPTIONS", "/", { token: null })).status).toBe(401);
  });

  it("leaves out ADL 2 and stored queries when the CDR has none (CDR_ADL2_TEMPLATES, CDR_STORED_QUERIES)", async () => {
    const off = { adl2Templates: false, storedQueries: false };
    const token = await harness.token({ scope: "user/template-*.r user/aql-*.rs" });
    expect(
      (await harness.call("GET", "/definition/template/adl2", { token }, {}, off)).status,
    ).toBe(404);
    expect(
      (await harness.call("GET", "/query/org.example::vitals", { token }, {}, off)).status,
    ).toBe(404);
    expect((await harness.call("GET", "/query/aql?q=x", { token }, {}, off)).status).toBe(200);
  });
});

describe("pre-flight reads", () => {
  it("answers 404 when the CDR holds no such composition", async () => {
    const token = await harness.token({ scope: "user/composition-Vital%20signs.r" });
    const response = await harness.call("GET", `${EHR}/composition/missing::x::1`, { token });
    expect(response.status).toBe(404);
  });

  it("reads the stored composition with the launcher's credential", async () => {
    const token = await harness.token({ scope: "user/composition-Vital%20signs.r" });
    const before = harness.stub.received.length;
    await harness.call("GET", `${EHR}/composition/${encodeURIComponent(STUB_COMPOSITION.vitals)}`, {
      token,
    });
    const preflight = harness.stub.received[before];
    expect(preflight?.headers["authorization"]).toBe(CDR_AUTHORIZATION);
    expect(preflight?.headers["accept"]).toBe("application/json");
  });
});
