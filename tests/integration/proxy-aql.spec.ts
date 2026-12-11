// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from "@playwright/test";
import {
  DEMO,
  EHR_ACTIVE,
  EHR_NOT_QUERYABLE,
  EHR_OTHER,
  NOTES_QUERY,
  POPULATION_QUERY,
} from "../integration-support/demo";
import { accessToken, launch } from "../integration-support/flow";
import {
  expectChallenge,
  jsonOf,
  type ProxyAnswer,
  proxyCall,
  rowsOf,
} from "../integration-support/proxy";

// The point of this file: the proxy's patient AQL check (docs/architecture.md, section 3.10, A1 to
// A10) runs against a real AQL engine, so a query it admits must return rows of the EHR in context
// only, and a query it refuses must name the rule.

async function token(baseURL: string, scope: string) {
  const launched = await launch(baseURL, {
    launchType: "standalone",
    client: "public",
    scope: `launch/patient ${scope}`,
    ehrId: EHR_ACTIVE,
  });
  return { base: launched.proxyBase, token: accessToken(launched) };
}

function notesOf(ehrId: string): string {
  return `SELECT c/uid/value, e/ehr_id/value FROM EHR e[ehr_id/value='${ehrId}'] CONTAINS COMPOSITION c`;
}

/** Asserts that every row's second column is the EHR in context, and that there are its notes. */
function expectRowsOfContext(answer: ProxyAnswer) {
  expect(answer.status).toBe(200);
  const rows = rowsOf(answer);
  expect(rows.length).toBeGreaterThanOrEqual(DEMO.compositionsPerEhr);
  for (const row of rows) expect(row.at(-1)).toBe(EHR_ACTIVE);
}

test.describe("ad hoc AQL in user context (ITS-REST Query API; AQL)", () => {
  test("a population query returns every queryable EHR and leaves out the one that is not (RM EHR IM §4.8.5)", async ({
    baseURL,
  }) => {
    const { base, token: bearer } = await token(baseURL ?? "", "user/aql-*.s");
    const answer = await proxyCall(base, bearer, "POST", "/query/aql", {
      body: { q: "SELECT e/ehr_id/value FROM EHR e" },
    });
    expect(answer.status).toBe(200);
    const ehrs = rowsOf(answer).map((row) => row[0]);
    expect(ehrs).toContain(EHR_ACTIVE);
    expect(ehrs).toContain(EHR_OTHER);
    expect(ehrs).not.toContain(EHR_NOT_QUERYABLE);
  });

  test("a stored population query runs with a user/ scope (ITS-REST Query API, stored query)", async ({
    baseURL,
  }) => {
    const { base, token: bearer } = await token(baseURL ?? "", `user/aql-${POPULATION_QUERY}.s`);
    const answer = await proxyCall(base, bearer, "GET", `/query/${POPULATION_QUERY}`);
    expect(answer.status).toBe(200);
    expect(jsonOf(answer)["name"]).toBe(POPULATION_QUERY);
    expect(rowsOf(answer).map((row) => row[0])).toContain(EHR_OTHER);
  });
});

test.describe("patient AQL held to the EHR in context (docs/architecture.md, section 3.10, P2)", () => {
  test("a literal ehr_id predicate of the EHR in context runs, and the CDR returns its rows only (A3, A4)", async ({
    baseURL,
  }) => {
    const { base, token: bearer } = await token(baseURL ?? "", "patient/aql-*.s");
    const get = await proxyCall(
      base,
      bearer,
      "GET",
      `/query/aql?q=${encodeURIComponent(notesOf(EHR_ACTIVE))}`,
    );
    expectRowsOfContext(get);
    const post = await proxyCall(base, bearer, "POST", "/query/aql", {
      body: { q: notesOf(EHR_ACTIVE) },
    });
    expectRowsOfContext(post);
  });

  test("a parameter bound to the EHR in context runs on GET and on POST (A4, ITS-REST Query parameters)", async ({
    baseURL,
  }) => {
    const { base, token: bearer } = await token(baseURL ?? "", "patient/aql-*.s");
    const q =
      "SELECT c/uid/value, e/ehr_id/value FROM EHR e[ehr_id/value=$eid] CONTAINS COMPOSITION c";
    expectRowsOfContext(
      await proxyCall(
        base,
        bearer,
        "GET",
        `/query/aql?q=${encodeURIComponent(q)}&eid=${EHR_ACTIVE}`,
      ),
    );
    expectRowsOfContext(
      await proxyCall(base, bearer, "POST", "/query/aql", {
        body: { q, query_parameters: { eid: EHR_ACTIVE } },
      }),
    );
  });

  test("a stored query with its parameter bound to the EHR in context runs the checked version (A7)", async ({
    baseURL,
  }) => {
    const { base, token: bearer } = await token(baseURL ?? "", `patient/aql-${NOTES_QUERY}.s`);
    const answer = await proxyCall(base, bearer, "POST", `/query/${NOTES_QUERY}`, {
      body: { query_parameters: { ehr_id: EHR_ACTIVE } },
    });
    expectRowsOfContext(answer);
    expect(jsonOf(answer)["name"]).toBe(NOTES_QUERY);
  });

  const refusals: readonly { rule: string; q: string; scope?: string }[] = [
    {
      rule: "A2/A3, a population query",
      q: "SELECT e/ehr_id/value FROM EHR e",
      scope: "user/aql-*.s",
    },
    { rule: "A4, another EHR's literal", q: notesOf(EHR_OTHER), scope: "user/aql-*.s" },
    {
      rule: "A3, a WHERE constraint in place of the predicate",
      q: `SELECT e/ehr_id/value FROM EHR e WHERE e/ehr_id/value = '${EHR_ACTIVE}'`,
      scope: "user/aql-*.s",
    },
    {
      rule: "A2, NOT CONTAINS",
      q: `SELECT e/ehr_id/value FROM EHR e[ehr_id/value='${EHR_ACTIVE}'] NOT CONTAINS COMPOSITION c`,
    },
    {
      rule: "A2, a COMPOSITION root",
      q: "SELECT c/uid/value FROM COMPOSITION c",
      scope: "user/aql-*.s",
    },
    {
      rule: "A1, a reverse solidus",
      q: `SELECT e/ehr_id/value FROM EHR e[ehr_id/value='${EHR_ACTIVE}\\' OR 1=1']`,
    },
  ];
  for (const refusal of refusals) {
    test(`refuses ${refusal.rule} with 403 insufficient_scope (RFC 6750 §3.1)`, async ({
      baseURL,
    }) => {
      const { base, token: bearer } = await token(baseURL ?? "", "patient/aql-*.s");
      const answer = await proxyCall(base, bearer, "POST", "/query/aql", {
        body: { q: refusal.q },
      });
      expectChallenge(answer, 403, "insufficient_scope", base, refusal.scope);
    });
  }

  test("refuses a parameter bound to another EHR (A4)", async ({ baseURL }) => {
    const { base, token: bearer } = await token(baseURL ?? "", "patient/aql-*.s");
    const q = "SELECT e/ehr_id/value FROM EHR e[ehr_id/value=$eid]";
    const answer = await proxyCall(base, bearer, "POST", "/query/aql", {
      body: { q, query_parameters: { eid: EHR_OTHER } },
    });
    expectChallenge(answer, 403, "insufficient_scope", base, "user/aql-*.s");
  });

  test("refuses an ehr_id that names another EHR than the one in context (A5)", async ({
    baseURL,
  }) => {
    const { base, token: bearer } = await token(baseURL ?? "", "patient/aql-*.s");
    const answer = await proxyCall(
      base,
      bearer,
      "GET",
      `/query/aql?q=${encodeURIComponent(notesOf(EHR_ACTIVE))}&ehr_id=${EHR_OTHER}`,
    );
    expectChallenge(answer, 403, "insufficient_scope", base);
  });

  test("refuses an unsafe parameter value (A8)", async ({ baseURL }) => {
    const { base, token: bearer } = await token(baseURL ?? "", "patient/aql-*.s");
    const q = `SELECT c/uid/value FROM EHR e[ehr_id/value='${EHR_ACTIVE}'] CONTAINS COMPOSITION c WHERE c/name/value = $name`;
    const answer = await proxyCall(base, bearer, "POST", "/query/aql", {
      body: { q, query_parameters: { name: "x' OR '1'='1" } },
    });
    expectChallenge(answer, 403, "insufficient_scope", base);
  });

  test("refuses a parameter outside a WHERE comparison value (A10)", async ({ baseURL }) => {
    const { base, token: bearer } = await token(baseURL ?? "", "patient/aql-*.s");
    const q = `SELECT c/uid/value FROM EHR e[ehr_id/value='${EHR_ACTIVE}'] CONTAINS COMPOSITION c[$archetype]`;
    const answer = await proxyCall(base, bearer, "POST", "/query/aql", {
      body: { q, query_parameters: { archetype: "openEHR-EHR-COMPOSITION.launcher_note.v0" } },
    });
    expectChallenge(answer, 403, "insufficient_scope", base);
  });

  test("refuses a raw plus in the query string with 400 invalid_request (P3)", async ({
    baseURL,
  }) => {
    const { base, token: bearer } = await token(baseURL ?? "", "patient/aql-*.s");
    const answer = await proxyCall(
      base,
      bearer,
      "GET",
      `/query/aql?q=SELECT+e/ehr_id/value+FROM+EHR+e[ehr_id/value='${EHR_ACTIVE}']`,
    );
    expectChallenge(answer, 400, "invalid_request", base);
  });

  test("refuses a repeated parameter with 400 invalid_request (A9)", async ({ baseURL }) => {
    const { base, token: bearer } = await token(baseURL ?? "", "patient/aql-*.s");
    const q = encodeURIComponent(notesOf(EHR_ACTIVE));
    const answer = await proxyCall(base, bearer, "GET", `/query/aql?q=${q}&fetch=1&FETCH=2`);
    expectChallenge(answer, 400, "invalid_request", base);
  });

  test("refuses the stored population query under a patient scope, naming the user scope (A7)", async ({
    baseURL,
  }) => {
    const { base, token: bearer } = await token(baseURL ?? "", "patient/aql-*.s");
    const answer = await proxyCall(base, bearer, "GET", `/query/${POPULATION_QUERY}`);
    expectChallenge(answer, 403, "insufficient_scope", base, `user/aql-${POPULATION_QUERY}.s`);
  });
});
