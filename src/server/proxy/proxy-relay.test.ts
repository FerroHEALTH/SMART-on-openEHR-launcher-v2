// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CDR_AUTHORIZATION,
  createProxyHarness,
  PROXY_BASE,
  type ProxyHarness,
  STUB_BASE_PATH,
} from "../../../tests/fixtures/proxy-harness";
import {
  STUB_CDR_PASSWORD,
  STUB_CDR_USERNAME,
  STUB_EHR,
  STUB_TEMPLATE,
} from "../../../tests/fixtures/stub-cdr";
import { CdrCredential } from "../cdr/config";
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
    expect(response.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'");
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

describe("the credential never leaves in a Location", () => {
  const FORMS = new CdrCredential(CDR_AUTHORIZATION, "CDR_PASSWORD_FILE").echoForms();
  const CREATE = `${EHR}/composition`;
  const ECHOES = [
    STUB_CDR_PASSWORD,
    encodeURIComponent(`${STUB_CDR_USERNAME}:${STUB_CDR_PASSWORD}`),
    CDR_AUTHORIZATION.slice("Basic ".length),
  ];

  async function expectClean(response: Response) {
    const text = await textOf(response);
    for (const form of FORMS) expect(text).not.toContain(form);
  }

  for (const status of [201, 303]) {
    for (const [kind, base] of [
      ["absolute", () => harness.cdrBase],
      ["path-absolute", () => STUB_BASE_PATH],
    ] as const) {
      it.each(ECHOES)(`redacts an echo in a ${kind} Location of a ${status} (%s)`, async (echo) => {
        harness.stub.answerNext(CREATE, {
          status,
          headers: { Location: `${base()}/ehr/${STUB_EHR.active}/composition/${echo}::x::1` },
        });
        const response = await harness.call("POST", CREATE, {
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        expect(response.status).toBe(status);
        expect(response.headers.get("location")).toMatch(new RegExp(`^${PROXY_BASE}/ehr/`));
        await expectClean(response);
      });
    }
  }

  it.each(ECHOES)(
    "answers 502 for a redirect outside the base that echoes it (%s)",
    async (echo) => {
      harness.stub.answerNext(CREATE, {
        status: 302,
        headers: { Location: `https://elsewhere.example.test/${echo}` },
      });
      const response = await harness.call("POST", CREATE, {
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      expect(response.status).toBe(502);
      expect(response.headers.get("location")).toBeNull();
      await expectClean(response);
    },
  );
});

describe("request bodies", () => {
  it("answers 413 from a declared Content-Length over CDR_MAX_REQUEST_BYTES without reading the body (RFC 9110 §15.5.14)", async () => {
    const token = await harness.token();
    const request = new Request(`${PROXY_BASE}${EHR}/composition`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "Content-Length": "999999",
      },
      body: "{}",
    });
    const before = harness.stub.received.length;
    const response = await serveProxy(
      request,
      { kind: "plain" },
      harness.context({}, { maxRequestBytes: 16 }),
    );
    expect(response.status).toBe(413);
    expect(request.bodyUsed).toBe(false);
    expect(harness.stub.received.length).toBe(before);
  });

  const streamed = async (chunks: string[], maxRequestBytes: number) => {
    const token = await harness.token();
    // NOTE: WHATWG Fetch, RequestInit `duplex`: a stream body needs "half"; the DOM typings the
    // project compiles against do not list it yet, so the init is a value, not a literal.
    const init = {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
          controller.close();
        },
      }),
      duplex: "half",
    };
    const request = new Request(`${PROXY_BASE}${EHR}/composition`, init);
    expect(request.headers.get("content-length")).toBeNull();
    return serveProxy(request, { kind: "plain" }, harness.context({}, { maxRequestBytes }));
  };

  it("answers 413 for a chunked body without Content-Length once it passes the limit", async () => {
    const before = harness.stub.received.length;
    const response = await streamed(["0123456789", "0123456789"], 16);
    expect(response.status).toBe(413);
    expect(harness.stub.received.length).toBe(before);
  });

  it("forwards a chunked body without Content-Length under the limit whole", async () => {
    const response = await streamed(['{"a":', '"b"}'], 16);
    expect(response.status).toBe(201);
    expect(harness.stub.received.at(-1)?.body).toBe('{"a":"b"}');
  });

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
