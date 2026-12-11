// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProxyHarness, type ProxyHarness } from "../../../tests/fixtures/proxy-harness";
import { STUB_EHR, STUB_HELD_QUERY } from "../../../tests/fixtures/stub-cdr";

let harness: ProxyHarness;

beforeAll(async () => {
  harness = await createProxyHarness();
});

afterAll(() => harness.close());

const CTX = STUB_EHR.active;
const OTHER = STUB_EHR.notModifiable;
const HELD = `SELECT e/ehr_id/value FROM EHR e[ehr_id/value='${CTX}']`;
const BY_PARAMETER = "SELECT e/ehr_id/value FROM EHR e[ehr_id/value=$ehr_id]";
const q = (query: string) => `/query/aql?q=${encodeURIComponent(query)}`;
const JSON_TYPE = { "Content-Type": "application/json" };

const patient = (scope = "patient/aql-*.s", ehrId: string | null = CTX) =>
  harness.token({
    sub: "patient-01",
    scope,
    ...(ehrId === null ? {} : { ehrId }),
  });
const queriesSince = (before: number) =>
  harness.stub.received.slice(before).filter((request) => request.path.startsWith("/query/"));

interface Call {
  readonly method?: string;
  readonly path: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
  readonly scope?: string;
}

async function call(entry: Call, token?: string) {
  return harness.call(entry.method ?? "GET", entry.path, {
    token: token ?? (await patient(entry.scope)),
    ...(entry.headers === undefined ? {} : { headers: entry.headers }),
    ...(entry.body === undefined ? {} : { body: entry.body }),
  });
}

async function expectRefused(
  entry: Call,
  status: 400 | 403,
  needed: string | undefined,
  mentions: string,
): Promise<void> {
  const before = harness.stub.received.length;
  const response = await call(entry);
  expect(response.status).toBe(status);
  const error = status === 400 ? "invalid_request" : "insufficient_scope";
  const challenge = response.headers.get("www-authenticate") ?? "";
  expect(challenge).toMatch(/^Bearer realm="/);
  expect(challenge).toContain(`error="${error}"`);
  const body: Record<string, string> = await response.json();
  expect(body["error"]).toBe(error);
  expect(body["error_description"]).toContain(mentions);
  if (needed === undefined) {
    expect(challenge).not.toContain("scope=");
  } else {
    expect(challenge).toContain(`scope="${needed}"`);
    expect(body["scope"]).toBe(needed);
    expect(body["error_description"]).toContain(needed);
    expect(body["error_description"]).toContain(needed.replace(/^patient\//, "user/"));
  }
  expect(queriesSince(before)).toEqual([]);
}

describe("patient-context AQL that provably reads the EHR in context is forwarded", () => {
  it("forwards GET with the query re-encoded, ehr_id and openehr-ehr-id set (A5, A6)", async () => {
    const before = harness.stub.received.length;
    const response = await call({ path: `${q(HELD)}&offset=0&fetch=10` });
    expect(response.status).toBe(200);
    const [sent] = queriesSince(before);
    expect(sent?.path).toBe("/query/aql");
    expect(sent?.search).not.toContain("+");
    expect([...new URLSearchParams(sent?.search).entries()]).toEqual([
      ["q", HELD],
      ["offset", "0"],
      ["fetch", "10"],
      ["ehr_id", CTX],
    ]);
    expect(sent?.headers["openehr-ehr-id"]).toBe(CTX);
  });

  it("forwards GET whose root parameter the app binds by its bare name (A4)", async () => {
    const before = harness.stub.received.length;
    const query = "SELECT e/ehr_id/value FROM EHR e[ehr_id/value=$eid]";
    const response = await call({ path: `${q(query)}&eid=${CTX}` });
    expect(response.status).toBe(200);
    expect([...new URLSearchParams(queriesSince(before)[0]?.search).entries()]).toEqual([
      ["q", query],
      ["eid", CTX],
      ["ehr_id", CTX],
    ]);
  });

  it("forwards GET with an ehr_id of the EHR in context in another case, which binds nothing (A5, A9)", async () => {
    const response = await call({ path: `${q(HELD)}&EHR_ID=${CTX}` });
    expect(response.status).toBe(200);
  });

  it("forwards GET with the openehr-ehr-id header of the EHR in context", async () => {
    const response = await call({ path: q(HELD), headers: { "openehr-ehr-id": CTX } });
    expect(response.status).toBe(200);
  });

  it("forwards POST as the JSON it checked, re-serialised (A6)", async () => {
    const before = harness.stub.received.length;
    const response = await call({
      method: "POST",
      path: "/query/aql",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ q: BY_PARAMETER, fetch: 5, query_parameters: { ehr_id: CTX } }),
    });
    expect(response.status).toBe(200);
    const [sent] = queriesSince(before);
    expect(JSON.parse(sent?.body ?? "")).toEqual({
      q: BY_PARAMETER,
      fetch: 5,
      query_parameters: { ehr_id: CTX },
    });
    expect(sent?.search).toBe(`?ehr_id=${CTX}`);
    expect(sent?.headers["content-type"]).toBe("application/json");
    expect(sent?.headers["openehr-ehr-id"]).toBe(CTX);
  });

  it("forwards a stored query at the exact version it checked (A7)", async () => {
    const before = harness.stub.received.length;
    const response = await call({
      method: "POST",
      path: `/query/${STUB_HELD_QUERY}/1`,
      headers: JSON_TYPE,
      body: JSON.stringify({ query_parameters: { ehr_id: CTX } }),
      scope: `patient/aql-${STUB_HELD_QUERY}.s`,
    });
    expect(response.status).toBe(200);
    expect(queriesSince(before).map((request) => decodeURIComponent(request.path))).toEqual([
      `/query/${STUB_HELD_QUERY}/1.10.0`,
    ]);
  });

  it("leaves a user/ token's AQL as the app sent it", async () => {
    const before = harness.stub.received.length;
    const token = await harness.token({ scope: "user/aql-*.s", ehrId: CTX });
    const path = `/query/aql?q=SELECT+e+FROM+EHR+e&ehr_id=${OTHER}`;
    expect((await harness.call("GET", path, { token })).status).toBe(200);
    expect(queriesSince(before)[0]?.search).toBe(`?q=SELECT+e+FROM+EHR+e&ehr_id=${OTHER}`);
  });
});

const AD_HOC = "patient/aql-*.s";
const STORED = `patient/aql-${STUB_HELD_QUERY}.s`;

describe("patient-context AQL that is not held is refused with 403 naming the scope (A1 to A8)", () => {
  it.each([
    ["a population query (A3)", { path: q("SELECT e/ehr_id/value FROM EHR e") }, "A3"],
    [
      "another EHR in the literal (A4)",
      { path: q(`SELECT e FROM EHR e[ehr_id/value='${OTHER}']`) },
      "A4",
    ],
    [
      "an OR predicate (A3)",
      { path: q(`SELECT e FROM EHR e[ehr_id/value='${CTX}' OR ehr_id/value='${OTHER}']`) },
      "A3",
    ],
    [
      "an OR between containments (A2)",
      {
        path: q(
          `SELECT c FROM EHR e[ehr_id/value='${CTX}'] CONTAINS COMPOSITION c OR COMPOSITION d`,
        ),
      },
      "A2",
    ],
    [
      "a nested CONTAINS of a second EHR (A2)",
      {
        path: q(
          `SELECT f FROM EHR e[ehr_id/value='${CTX}'] CONTAINS (COMPOSITION c CONTAINS EHR f)`,
        ),
      },
      "A2",
    ],
    [
      "the predicate in a comment (A3)",
      { path: q(`SELECT e FROM EHR e -- [ehr_id/value='${CTX}']\n`) },
      "A3",
    ],
    [
      "the EHR id in a string literal (A3)",
      { path: q(`SELECT 'FROM EHR e[ehr_id/value=${CTX}]' FROM EHR e`) },
      "A3",
    ],
    [
      "a WHERE constraint instead of the FROM form (A3)",
      { path: q(`SELECT e FROM EHR e WHERE e/ehr_id/value = '${CTX}'`) },
      "FROM clause",
    ],
    [
      "a unicode lookalike in FROM (A1)",
      { path: q(`SELECT e FRОM EHR e[ehr_id/value='${CTX}']`) },
      "A1",
    ],
    ["a query that does not parse (A1)", { path: q("SELECT 1") }, "EHR in context"],
    [
      "a parameter that substitutes another EHR (A4)",
      { path: `${q("SELECT e FROM EHR e[ehr_id/value=$p]")}&p=${OTHER}` },
      "A4",
    ],
    ["an unbound parameter (A4)", { path: q(BY_PARAMETER) }, "not bound"],
    [
      "GET $ehr_id that only the ehr_id query parameter names, which binds no AQL parameter (A4)",
      { path: `${q(BY_PARAMETER)}&ehr_id=${CTX}` },
      `bind no AQL parameter`,
    ],
    [
      "GET $ehr_id, naming the literal that fixes it (A4)",
      { path: `${q(BY_PARAMETER)}&ehr_id=${CTX}` },
      `write the id as the literal '${CTX}'`,
    ],
    [
      "GET $EHR_ID that only an EHR_ID query parameter names (A4)",
      {
        path: `${q("SELECT e/ehr_id/value FROM EHR e[ehr_id/value=$EHR_ID]")}&EHR_ID=${CTX}`,
      },
      "$EHR_ID in the ehr_id/value predicate is not bound",
    ],
    [
      "GET $ehr_id that only the openehr-ehr-id header names (A4)",
      { path: q(BY_PARAMETER), headers: { "openehr-ehr-id": CTX } },
      "openehr-ehr-id header",
    ],
    [
      "POST $ehr_id that only the ehr_id URL parameter names (A4)",
      {
        method: "POST",
        path: `/query/aql?ehr_id=${CTX}`,
        headers: JSON_TYPE,
        body: JSON.stringify({ q: BY_PARAMETER }),
      },
      "query_parameters on POST",
    ],
    ["ehr_id naming another EHR (A5)", { path: `${q(HELD)}&ehr_id=${OTHER}` }, "A5"],
    ["EHR_ID naming another EHR, any case (A5)", { path: `${q(HELD)}&EHR_ID=${OTHER}` }, "EHR_ID"],
    [
      "openehr-ehr-id naming another EHR (A5)",
      { path: q(HELD), headers: { "OpenEHR-EHR-ID": OTHER } },
      "openehr-ehr-id",
    ],
    [
      "a backslash that ends a literal for one reader and not another (A1)",
      {
        path: q(
          `SELECT 'a\\' FROM EHR o CONTAINS COMPOSITION c -- ' FROM EHR e[ehr_id/value='${CTX}'] CONTAINS COMPOSITION c`,
        ),
      },
      "A1",
    ],
    [
      "NOT CONTAINS (A2)",
      { path: q(`SELECT c FROM EHR e[ehr_id/value='${CTX}'] NOT CONTAINS COMPOSITION c`) },
      "NOT CONTAINS",
    ],
    [
      "a parameter inside a function call, even with a safe value (A10)",
      { path: `${q(`SELECT LENGTH($p) FROM EHR e[ehr_id/value='${CTX}']`)}&p=1` },
      "A10",
    ],
    [
      "a parameter that carries AQL into a function call (A8)",
      {
        path: `${q(`SELECT LENGTH($p) FROM EHR e[ehr_id/value='${CTX}'] CONTAINS COMPOSITION c`)}&p=${encodeURIComponent("1) FROM EHR o CONTAINS COMPOSITION c -- ")}`,
      },
      "A8",
    ],
    [
      "an archetype id parameter that carries a second EHR (A8)",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({
          q: `SELECT c FROM EHR e[ehr_id/value='${CTX}'] CONTAINS COMPOSITION c[$p]`,
          query_parameters: {
            p: "openEHR-EHR-COMPOSITION.a.v1] OR EHR o CONTAINS COMPOSITION d[openEHR-EHR-COMPOSITION.a.v1",
          },
        }),
      },
      "A8",
    ],
    [
      "an archetype id parameter with a safe value (A10)",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({
          q: `SELECT c FROM EHR e[ehr_id/value='${CTX}'] CONTAINS COMPOSITION c[$p]`,
          query_parameters: { p: "openEHR-EHR-COMPOSITION.a.v1" },
        }),
      },
      "A10",
    ],
    [
      "a parameter value with -- that could comment out the rest of a line (A8)",
      { path: `${q(`${HELD} WHERE e/x = $p`)}&p=${encodeURIComponent("a--b")}` },
      "A8",
    ],
    [
      "a parameter value with a space (A8)",
      { path: `${q(`${HELD} WHERE e/x = $p`)}&p=${encodeURIComponent("a b")}` },
      "A8",
    ],
    [
      "a parameter value with a quote (A8)",
      { path: `${q(HELD)}&p=${encodeURIComponent("x' OR '1")}` },
      "A8",
    ],
    [
      "POST query_parameters.ehr_id naming another EHR (A5)",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({ q: BY_PARAMETER, query_parameters: { ehr_id: OTHER } }),
      },
      "A5",
    ],
    [
      "POST with ehr_id in the URL naming another EHR (A5)",
      {
        method: "POST",
        path: `/query/aql?ehr_id=${OTHER}`,
        headers: JSON_TYPE,
        body: JSON.stringify({ q: HELD }),
      },
      "A5",
    ],
    [
      "POST $ehr_id bound by the URL to the context but query_parameters to another (A5)",
      {
        method: "POST",
        path: `/query/aql?ehr_id=${CTX}`,
        headers: JSON_TYPE,
        body: JSON.stringify({ q: BY_PARAMETER, query_parameters: { ehr_id: OTHER } }),
      },
      "A5",
    ],
  ])("refuses %s", async (_name, entry, mentions) => {
    await expectRefused(entry, 403, AD_HOC, mentions);
  });

  it("refuses a token with a patient/ scope and no EHR in context", async () => {
    const before = harness.stub.received.length;
    const token = await patient("patient/aql-*.s", null);
    const response = await harness.call("GET", q(HELD), { token });
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain('scope="user/aql-*.s"');
    expect(harness.stub.received.length).toBe(before);
  });

  it("refuses the latest version of a stored query that reads every EHR (A7, A3)", async () => {
    await expectRefused(
      {
        path: `/query/${STUB_HELD_QUERY}?ehr_id=${CTX}`,
        scope: `patient/aql-${STUB_HELD_QUERY}.s`,
      },
      403,
      STORED,
      "A3",
    );
  });

  it("refuses a stored query run on GET whose $ehr_id only the ehr_id query parameter names (A7, A4)", async () => {
    await expectRefused(
      {
        path: `/query/${STUB_HELD_QUERY}/1?ehr_id=${CTX}`,
        scope: `patient/aql-${STUB_HELD_QUERY}.s`,
      },
      403,
      STORED,
      "bind no AQL parameter",
    );
  });

  it("refuses a stored query whose text binds $ehr_id to nothing the app sent (A7, A4)", async () => {
    await expectRefused(
      { path: `/query/${STUB_HELD_QUERY}/1.9.0`, scope: `patient/aql-${STUB_HELD_QUERY}.s` },
      403,
      STORED,
      "A4",
    );
  });
});

describe("a malformed patient-context AQL request is 400 invalid_request (RFC 6750 section 3.1)", () => {
  it.each([
    [
      "a raw + in the query string (P3)",
      { path: `/query/aql?q=SELECT+e+FROM+EHR+e[ehr_id/value='${CTX}']` },
      "%2B",
    ],
    [
      "the query_parameters= form on GET (A6)",
      { path: `${q(HELD)}&query_parameters=${encodeURIComponent("ehr_id=x")}` },
      "query_parameters",
    ],
    ["a case variant of q", { path: `/query/aql?Q=${encodeURIComponent(HELD)}` }, "case variant"],
    ["a repeated q", { path: `${q(HELD)}&${q(HELD).slice(11)}` }, "repeats"],
    ["a parameter repeated in another case", { path: `${q(HELD)}&p=1&P=2` }, "repeats"],
    [
      "a $-prefixed parameter name",
      { path: `${q(HELD)}&%24ehr_id=${OTHER}` },
      "not an AQL parameter name",
    ],
    ["a bad percent-encoding", { path: `${q(HELD)}&p=%C3` }, "percent-encoding"],
    ["a non-numeric offset", { path: `${q(HELD)}&offset=x` }, "offset"],
    ["a fetch with a leading zero", { path: `${q(HELD)}&fetch=01` }, "leading zeros"],
    ["a GET parameter the query does not name (A9)", { path: `${q(HELD)}&zz=abc` }, "no $zz"],
    [
      "a query_parameters.ehr_id the query does not name (A9)",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({ q: HELD, query_parameters: { ehr_id: CTX } }),
      },
      "no $ehr_id",
    ],
    [
      "a query_parameters member the query does not name (A9)",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({ q: HELD, query_parameters: { zz: "abc" } }),
      },
      "no $zz",
    ],
    [
      "an integer parameter beyond 2^53-1 (A6)",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: `{"q": ${JSON.stringify(`${HELD} WHERE e/x = $n`)}, "query_parameters": {"n": 9007199254740993}}`,
      },
      "2^53-1",
    ],
    [
      "a number parameter that overflows to infinity (A6)",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: `{"q": ${JSON.stringify(`${HELD} WHERE e/x = $n`)}, "query_parameters": {"n": 1e999}}`,
      },
      "finite number",
    ],
    ["an empty parameter name", { path: `${q(HELD)}&=x` }, "not an AQL parameter name"],
    [
      "POST with q repeated through a JSON escape",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: `{"q": ${JSON.stringify(HELD)}, "\\u0071": "SELECT e FROM EHR e"}`,
      },
      "JSON body is refused",
    ],
    ["a missing q", { path: `/query/aql?ehr_id=${CTX}` }, "q, the AQL query, is missing"],
    [
      "q on a stored query run",
      { path: `/query/${STUB_HELD_QUERY}?q=x`, scope: `patient/aql-${STUB_HELD_QUERY}.s` },
      "stored query",
    ],
    [
      "POST with another media type",
      { method: "POST", path: "/query/aql", headers: { "Content-Type": "text/plain" }, body: HELD },
      "application/json",
    ],
    [
      "POST in another charset",
      {
        method: "POST",
        path: "/query/aql",
        headers: { "Content-Type": "application/json; charset=utf-16" },
        body: "{}",
      },
      "UTF-8",
    ],
    [
      "POST with a repeated q member",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: `{"q": ${JSON.stringify(HELD)}, "q": "SELECT e FROM EHR e"}`,
      },
      "JSON body is refused",
    ],
    [
      "POST with a member ITS-REST does not define",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({ q: HELD, ehr_id: CTX }),
      },
      "ehr_id",
    ],
    [
      "POST whose body is an array",
      { method: "POST", path: "/query/aql", headers: JSON_TYPE, body: "[]" },
      "an object",
    ],
    [
      "POST without q",
      { method: "POST", path: "/query/aql", headers: JSON_TYPE, body: "{}" },
      "needs q",
    ],
    [
      "POST with a negative fetch",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({ q: HELD, fetch: -1 }),
      },
      "fetch",
    ],
    [
      "POST with query_parameters that is not an object",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({ q: HELD, query_parameters: [] }),
      },
      "query_parameters",
    ],
    [
      "POST with an object parameter value",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({ q: HELD, query_parameters: { p: {} } }),
      },
      "a string, a boolean, or a finite number",
    ],
    [
      "POST with a $-prefixed parameter",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({ q: HELD, query_parameters: { $ehr_id: OTHER } }),
      },
      "not an AQL parameter name",
    ],
    [
      "POST with case-colliding parameters",
      {
        method: "POST",
        path: "/query/aql",
        headers: JSON_TYPE,
        body: JSON.stringify({ q: HELD, query_parameters: { p: 1, P: 2 } }),
      },
      "repeats",
    ],
    [
      "POST with an AQL parameter in the URL",
      {
        method: "POST",
        path: "/query/aql?p=1",
        headers: JSON_TYPE,
        body: JSON.stringify({ q: HELD }),
      },
      "not read on POST",
    ],
  ])("refuses %s", async (_name, entry, mentions) => {
    await expectRefused(entry, 400, undefined, mentions);
  });
});

describe("a held call that ITS-REST gives no body forwards none", () => {
  it("forwards POST with typed parameter values (A8 keeps numbers and booleans)", async () => {
    const response = await call({
      method: "POST",
      path: "/query/aql",
      headers: JSON_TYPE,
      body: JSON.stringify({
        q: `${HELD} WHERE e/x = $n AND e/y = $b AND e/z = $s`,
        query_parameters: { n: 38.5, b: true, s: "at0.64" },
      }),
    });
    expect(response.status).toBe(200);
  });

  it("refuses a GET that declares a body with 400 and sends nothing to the CDR", async () => {
    const before = harness.stub.received.length;
    const response = await call({ path: q(HELD), headers: { "Content-Length": "4" } });
    expect(response.status).toBe(400);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('error="invalid_request"');
    expect(((await response.json()) as Record<string, string>)["error_description"]).toContain(
      "carries no request body",
    );
    expect(harness.stub.received.length).toBe(before);
  });
});
