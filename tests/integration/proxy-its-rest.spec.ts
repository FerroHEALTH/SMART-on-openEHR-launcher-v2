// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { expect, test } from "../e2e-support/hydration";
import { DEMO, EHR_ACTIVE, EHR_NOT_MODIFIABLE } from "../integration-support/demo";
import { accessToken, launch } from "../integration-support/flow";
import { jsonOf, proxyCall, rowsOf } from "../integration-support/proxy";

const TEMPLATE = encodeURIComponent(DEMO.template.id);

async function patientToken(baseURL: string, ehrId: string, scope: string) {
  const launched = await launch(baseURL, {
    launchType: "standalone",
    client: "public",
    scope: `launch/patient ${scope}`,
    ehrId,
  });
  return { base: launched.proxyBase, token: accessToken(launched) };
}

/** Returns the uid of the first note of `ehrId`, read through the proxy with patient AQL. */
async function firstNote(base: string, token: string, ehrId: string): Promise<string> {
  const q = `SELECT c/uid/value FROM EHR e[ehr_id/value='${ehrId}'] CONTAINS COMPOSITION c`;
  const answer = await proxyCall(base, token, "POST", "/query/aql", { body: { q } });
  expect(answer.status).toBe(200);
  const uid = rowsOf(answer)[0]?.[0];
  if (typeof uid !== "string") throw new Error("the demo EHR holds no note");
  return uid;
}

test.describe("proxied ITS-REST calls on the seeded CDR (openEHR ITS-REST 1.1.0)", () => {
  test("reads EHR_STATUS with any resource scope for the EHR in context (docs/architecture.md P1)", async ({
    baseURL,
  }) => {
    const { base, token } = await patientToken(
      baseURL ?? "",
      EHR_NOT_MODIFIABLE,
      `patient/composition-${TEMPLATE}.r patient/aql-*.s`,
    );
    const status = await proxyCall(base, token, "GET", `/ehr/${EHR_NOT_MODIFIABLE}/ehr_status`);
    expect(status.status).toBe(200);
    expect(jsonOf(status)["is_modifiable"]).toBe(false);
  });

  test("reads a composition under a template-specific scope after the pre-flight read (SMART on openEHR, Scopes)", async ({
    baseURL,
  }) => {
    const { base, token } = await patientToken(
      baseURL ?? "",
      EHR_ACTIVE,
      `patient/composition-${TEMPLATE}.r patient/aql-*.s`,
    );
    const uid = await firstNote(base, token, EHR_ACTIVE);
    const read = await proxyCall(base, token, "GET", `/ehr/${EHR_ACTIVE}/composition/${uid}`);
    expect(read.status).toBe(200);
    const composition = jsonOf(read);
    expect(composition["_type"]).toBe("COMPOSITION");
    expect(composition["uid"]).toEqual({ _type: "OBJECT_VERSION_ID", value: uid });
  });

  test("refuses a read under a scope for another template with its RFC 6750 challenge (RFC 6750 §3.1)", async ({
    baseURL,
  }) => {
    const { base, token } = await patientToken(
      baseURL ?? "",
      EHR_ACTIVE,
      "patient/composition-Another%20template.r patient/aql-*.s",
    );
    const uid = await firstNote(base, token, EHR_ACTIVE);
    const read = await proxyCall(base, token, "GET", `/ehr/${EHR_ACTIVE}/composition/${uid}`);
    expect(read.status).toBe(403);
    expect(read.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    expect(read.headers.get("www-authenticate")).toContain(
      `scope="patient/composition-${TEMPLATE}.r"`,
    );
  });

  test("creates, updates and deletes a composition in the EHR in context (ITS-REST EHR API, COMPOSITION)", async ({
    baseURL,
  }) => {
    const { base, token } = await patientToken(
      baseURL ?? "",
      EHR_ACTIVE,
      `patient/composition-${TEMPLATE}.crud patient/aql-*.s`,
    );
    const uid = await firstNote(base, token, EHR_ACTIVE);
    const { uid: _uid, ...body } = jsonOf(
      await proxyCall(base, token, "GET", `/ehr/${EHR_ACTIVE}/composition/${uid}`),
    );

    const created = await proxyCall(base, token, "POST", `/ehr/${EHR_ACTIVE}/composition`, {
      body,
      headers: { Prefer: "return=minimal" },
    });
    expect(created.status).toBe(201);
    // NOTE: ITS-REST "Location": the CDR's URL is rewritten to the proxy base, never relayed.
    const location = created.headers.get("location") ?? "";
    expect(location.startsWith(`${base}/ehr/${EHR_ACTIVE}/composition/`)).toBe(true);
    const version = (created.headers.get("etag") ?? "").replace(/^W\//, "").replace(/"/g, "");
    const versioned = version.split("::")[0] ?? "";

    const updated = await proxyCall(
      base,
      token,
      "PUT",
      `/ehr/${EHR_ACTIVE}/composition/${versioned}`,
      { body, headers: { "If-Match": `"${version}"`, Prefer: "return=minimal" } },
    );
    // NOTE: ITS-REST composition_update.yaml: return=minimal answers 204 with the new version's ETag.
    expect(updated.status).toBe(204);
    const next = (updated.headers.get("etag") ?? "").replace(/^W\//, "").replace(/"/g, "");
    expect(next.endsWith("::2")).toBe(true);

    const deleted = await proxyCall(
      base,
      token,
      "DELETE",
      `/ehr/${EHR_ACTIVE}/composition/${next}`,
    );
    expect(deleted.status).toBe(204);
  });

  test("relays the CDR's refusal of a write to an EHR that is not modifiable (RM EHR IM §4.8.5)", async ({
    baseURL,
  }) => {
    const { base, token } = await patientToken(
      baseURL ?? "",
      EHR_NOT_MODIFIABLE,
      `patient/composition-${TEMPLATE}.cr patient/aql-*.s`,
    );
    const uid = await firstNote(base, token, EHR_NOT_MODIFIABLE);
    const { uid: _uid, ...body } = jsonOf(
      await proxyCall(base, token, "GET", `/ehr/${EHR_NOT_MODIFIABLE}/composition/${uid}`),
    );
    const refused = await proxyCall(base, token, "POST", `/ehr/${EHR_NOT_MODIFIABLE}/composition`, {
      body,
    });
    expect(refused.status).toBe(409);
    expect(refused.headers.get("content-type")).toContain("application/problem+json");
  });
});
