// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { BASE, json, routedFetch } from "../../../tests/fixtures/sample-app";
import {
  parseChallenge,
  proxyRequestOf,
  resultSetOf,
  runProxyCall,
  sendRequest,
} from "./proxy-call";

const EHR = "c89b7177-a5be-41bd-9d4f-92815ff2b310";

describe("proxyRequestOf (openEHR ITS-REST 1.1.0)", () => {
  it("reads an EHR with GET /ehr/{ehr_id}", () => {
    expect(proxyRequestOf(BASE, { kind: "ehr-read", ehrId: EHR })).toEqual({
      method: "GET",
      url: `${BASE}/ehr/${EHR}`,
    });
  });

  it("asks the system for its options with OPTIONS / (System API)", () => {
    expect(proxyRequestOf(BASE, { kind: "system-options" })).toEqual({
      method: "OPTIONS",
      url: `${BASE}/`,
    });
  });

  it("reads the EHR_STATUS with GET /ehr/{ehr_id}/ehr_status", () => {
    expect(proxyRequestOf(BASE, { kind: "ehr-status", ehrId: EHR }).url).toBe(
      `${BASE}/ehr/${EHR}/ehr_status`,
    );
  });

  it("reads the episode's folder with GET /ehr/{ehr_id}/directory?path=", () => {
    expect(
      proxyRequestOf(BASE, { kind: "episode", ehrId: EHR, episodeId: "episodes/episode-1" }).url,
    ).toBe(`${BASE}/ehr/${EHR}/directory?path=episodes%2Fepisode-1`);
  });

  it("runs a stored query with GET /query/{name} and the ehr_id in context", () => {
    expect(
      proxyRequestOf(BASE, { kind: "stored-query", name: "org.example::vitals", ehrId: EHR }).url,
    ).toBe(`${BASE}/query/org.example%3A%3Avitals?ehr_id=${EHR}`);
    expect(
      proxyRequestOf(BASE, { kind: "stored-query", name: "org.example::vitals", ehrId: undefined })
        .url,
    ).toBe(`${BASE}/query/org.example%3A%3Avitals`);
  });

  it("posts ad-hoc AQL as JSON to /query/aql", () => {
    expect(proxyRequestOf(BASE, { kind: "adhoc-aql", q: "SELECT 1 + 1" })).toEqual({
      method: "POST",
      url: `${BASE}/query/aql`,
      body: '{"q":"SELECT 1 + 1"}',
    });
  });
});

describe("parseChallenge (RFC 9110 §11.6.1; RFC 6750 §3)", () => {
  it("reads quoted and token parameters with escapes", () => {
    expect(
      parseChallenge(
        'Bearer realm="https://x.test/v1", error="insufficient_scope", error_description="needs \\"user/aql-*.s\\"", scope=openid',
      ),
    ).toEqual({
      scheme: "Bearer",
      params: {
        realm: "https://x.test/v1",
        error: "insufficient_scope",
        error_description: 'needs "user/aql-*.s"',
        scope: "openid",
      },
    });
  });

  it("reads a bare scheme and lower-cases parameter names", () => {
    expect(parseChallenge("Bearer")).toEqual({ scheme: "Bearer", params: {} });
    expect(parseChallenge('Bearer Error="invalid_token"')?.params).toEqual({
      error: "invalid_token",
    });
  });

  it("stops at a parameter without a value, and gives nothing for no scheme", () => {
    expect(parseChallenge("Bearer realm")).toEqual({ scheme: "Bearer", params: {} });
    expect(parseChallenge('Bearer a="1" b="2"')).toEqual({ scheme: "Bearer", params: { a: "1" } });
    expect(parseChallenge("")).toBeUndefined();
    expect(parseChallenge("Bearer ,")).toEqual({ scheme: "Bearer", params: {} });
  });
});

describe("runProxyCall", () => {
  it("sends the access token as a Bearer token and parses a JSON answer (RFC 6750 §2.1)", async () => {
    const { fetchImpl, calls } = routedFetch({
      [`${BASE}/query/aql`]: () => json({ columns: [{ name: "#0" }], rows: [[EHR]] }),
    });
    const result = await runProxyCall(
      BASE,
      "token-1",
      { kind: "adhoc-aql", q: "SELECT 1" },
      fetchImpl,
    );
    expect(result.ok && result.value.status).toBe(200);
    expect(result.ok && result.value.json).toEqual({ columns: [{ name: "#0" }], rows: [[EHR]] });
    const headers = new Headers(calls[0]?.init?.headers);
    expect(headers.get("authorization")).toBe("Bearer token-1");
    expect(headers.get("content-type")).toBe("application/json");
    expect(calls[0]?.init?.method).toBe("POST");
  });

  it("keeps the RFC 6750 challenge of a refusal", async () => {
    const { fetchImpl } = routedFetch({
      [`${BASE}/ehr/${EHR}`]: () =>
        json({ error: "invalid_token" }, 401, {
          "WWW-Authenticate": 'Bearer error="invalid_token", error_description="expired"',
        }),
    });
    const result = await runProxyCall(BASE, "t", { kind: "ehr-read", ehrId: EHR }, fetchImpl);
    expect(result.ok && result.value.challenge).toEqual({
      scheme: "Bearer",
      params: { error: "invalid_token", error_description: "expired" },
    });
  });

  it("keeps a body that is not JSON as text, and an empty body as empty", async () => {
    const { fetchImpl } = routedFetch({
      [`${BASE}/ehr/a`]: () => new Response("plain", { status: 502 }),
      [`${BASE}/ehr/b`]: () => new Response(null, { status: 204 }),
    });
    const plain = await runProxyCall(BASE, "t", { kind: "ehr-read", ehrId: "a" }, fetchImpl);
    expect(plain.ok && [plain.value.bodyText, plain.value.json]).toEqual(["plain", undefined]);
    expect(plain.ok && plain.value.challenge).toBeUndefined();
    const empty = await runProxyCall(BASE, "t", { kind: "ehr-read", ehrId: "b" }, fetchImpl);
    expect(empty.ok && empty.value.bodyText).toBe("");
  });

  it("says which request got no answer", async () => {
    const { fetchImpl } = routedFetch({});
    const result = await runProxyCall(BASE, "t", { kind: "ehr-read", ehrId: EHR }, fetchImpl);
    expect(result).toEqual({
      ok: false,
      error: `GET ${BASE}/ehr/${EHR} got no answer: no route for ${BASE}/ehr/${EHR}`,
    });
  });
});

describe("resultSetOf", () => {
  it("reads the column names and rows of a result set", () => {
    expect(resultSetOf({ columns: [{ name: "id" }, {}], rows: [[1, 2]] })).toEqual({
      columns: ["id", "#1"],
      rows: [[1, 2]],
    });
  });

  it.each([[null], [[]], [{ columns: [] }], [{ columns: [], rows: [1] }]])(
    "gives nothing for %j",
    (body) => {
      expect(resultSetOf(body)).toBeUndefined();
    },
  );
});

describe("sendRequest", () => {
  it("sends no Authorization header without a token, as a discovery read does", async () => {
    const { fetchImpl, calls } = routedFetch({ [`${BASE}/doc`]: () => json({ a: 1 }) });
    const result = await sendRequest({ method: "GET", url: `${BASE}/doc` }, undefined, fetchImpl);
    expect(result.ok && result.value.json).toEqual({ a: 1 });
    expect(new Headers(calls[0]?.init?.headers).has("Authorization")).toBe(false);
  });
});
