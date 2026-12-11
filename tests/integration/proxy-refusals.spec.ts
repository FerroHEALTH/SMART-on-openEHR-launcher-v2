// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from "../e2e-support/hydration";
import { EHR_ACTIVE, EHR_OTHER } from "../integration-support/demo";
import { accessToken, launch } from "../integration-support/flow";
import { expectChallenge, proxyCall } from "../integration-support/proxy";

async function patientToken(baseURL: string, scope: string) {
  const launched = await launch(baseURL, {
    launchType: "standalone",
    client: "public",
    scope: `launch/patient ${scope}`,
    ehrId: EHR_ACTIVE,
  });
  return { base: launched.proxyBase, token: accessToken(launched) };
}

test.describe("the proxy's refusals in front of the seeded CDR (RFC 6750 §3)", () => {
  test("answers a call without a token with 401 and a bare Bearer challenge (RFC 6750 §3.1)", async ({
    baseURL,
  }) => {
    const { base } = await patientToken(baseURL ?? "", "patient/composition-*.r");
    const answer = await proxyCall(base, null, "GET", `/ehr/${EHR_ACTIVE}`);
    expect(answer.status).toBe(401);
    expect(answer.headers.get("www-authenticate")).toBe(`Bearer realm="${base}"`);
  });

  test("refuses an altered token with 401 invalid_token (RFC 6750 §3.1)", async ({ baseURL }) => {
    const { base, token } = await patientToken(baseURL ?? "", "patient/composition-*.r");
    const altered = `${token.slice(0, -4)}AAAA`;
    const answer = await proxyCall(base, altered, "GET", `/ehr/${EHR_ACTIVE}`);
    expectChallenge(answer, 401, "invalid_token", base);
  });

  test("refuses an alg none token with 401 invalid_token (RFC 8725 §3.1)", async ({ baseURL }) => {
    const { base, token } = await patientToken(baseURL ?? "", "patient/composition-*.r");
    const [, payload] = token.split(".");
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "at+jwt" })).toString(
      "base64url",
    );
    const answer = await proxyCall(base, `${header}.${payload}.`, "GET", `/ehr/${EHR_ACTIVE}`);
    expectChallenge(answer, 401, "invalid_token", base);
  });

  test("refuses a patient launch's token without an aql- scope with 403 naming patient/aql-*.s (RFC 6750 §3.1)", async ({
    baseURL,
  }) => {
    // Owner decision 2026-12-11 (#172): a token with an EHR in context names the patient/ scope.
    const { base, token } = await patientToken(baseURL ?? "", "patient/composition-*.r");
    const answer = await proxyCall(base, token, "POST", "/query/aql", {
      body: { q: `SELECT e/ehr_id/value FROM EHR e[ehr_id/value='${EHR_ACTIVE}']` },
    });
    expectChallenge(answer, 403, "insufficient_scope", base, "patient/aql-*.s");
  });

  test("refuses a token without an EHR in context and without an aql- scope with 403 naming user/aql-*.s (RFC 6750 §3.1)", async ({
    baseURL,
  }) => {
    const launched = await launch(baseURL ?? "", {
      launchType: "standalone",
      client: "public",
      scope: "user/composition-*.r",
      ehrId: EHR_ACTIVE,
      userType: "practitioner",
    });
    expect(launched.token.body["ehrId"]).toBeUndefined();
    const base = launched.proxyBase;
    const answer = await proxyCall(base, accessToken(launched), "POST", "/query/aql", {
      body: { q: "SELECT e/ehr_id/value FROM EHR e" },
    });
    expectChallenge(answer, 403, "insufficient_scope", base, "user/aql-*.s");
  });

  test("refuses a patient/ call on another EHR than the one in context (SMART on openEHR, Scopes)", async ({
    baseURL,
  }) => {
    const { base, token } = await patientToken(baseURL ?? "", "patient/composition-*.r");
    const answer = await proxyCall(base, token, "GET", `/ehr/${EHR_OTHER}/directory`);
    expectChallenge(answer, 403, "insufficient_scope", base);
  });

  test("refuses EHR creation, which no scope family names (docs/architecture.md, section 3.10)", async ({
    baseURL,
  }) => {
    const { base, token } = await patientToken(baseURL ?? "", "patient/composition-*.cruds");
    const answer = await proxyCall(base, token, "POST", "/ehr", { body: {} });
    expectChallenge(answer, 403, "insufficient_scope", base);
  });

  test("refuses the Demographic API, which no scope family names (docs/architecture.md, section 3.10)", async ({
    baseURL,
  }) => {
    const { base, token } = await patientToken(baseURL ?? "", "patient/composition-*.cruds");
    const answer = await proxyCall(base, token, "GET", "/demographic/party");
    expectChallenge(answer, 403, "insufficient_scope", base);
  });

  test("answers 404 for a path outside ITS-REST 1.1.0 and an encoded dot segment, and forwards neither", async ({
    baseURL,
  }) => {
    const { base, token } = await patientToken(baseURL ?? "", "patient/composition-*.r");
    for (const path of ["/health/readiness", "/ehr/..%2F..%2F..%2Fscim%2Fv2%2FUsers"]) {
      const answer = await proxyCall(base, token, "GET", path);
      expect(answer.status, path).toBe(404);
      expect(answer.text).not.toContain("_type");
    }
  });

  test("refuses an openehr-ehr-id header that names another EHR than the path (ITS-REST Query, ehr_id)", async ({
    baseURL,
  }) => {
    const { base, token } = await patientToken(baseURL ?? "", "patient/composition-*.r");
    const answer = await proxyCall(base, token, "GET", `/ehr/${EHR_ACTIVE}/directory`, {
      headers: { "openehr-ehr-id": EHR_OTHER },
    });
    expectChallenge(answer, 400, "invalid_request", base);
  });
});
