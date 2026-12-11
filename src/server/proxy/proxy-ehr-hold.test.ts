// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProxyHarness, type ProxyHarness } from "../../../tests/fixtures/proxy-harness";
import { STUB_COMPOSITION, STUB_EHR } from "../../../tests/fixtures/stub-cdr";

let harness: ProxyHarness;

beforeAll(async () => {
  harness = await createProxyHarness();
});

afterAll(() => harness.close());

const EHR = `/ehr/${STUB_EHR.active}`;
const OTHER = `/ehr/${STUB_EHR.notModifiable}`;
const UID = encodeURIComponent(STUB_COMPOSITION.vitals);
const VUID = STUB_COMPOSITION.vitals.split("::")[0] ?? "";
const CANONICAL = JSON.stringify({
  _type: "COMPOSITION",
  archetype_details: { template_id: { value: "Vital signs" } },
});
const ALL = "patient/composition-*.cruds patient/aql-*.rs";

// NOTE: docs/architecture.md section 3.10: ctx is patient only when {ehr_id} is the token's
// ehrId; one row per path-based operation the proxy forwards.
const PATHS: readonly (readonly [string, string])[] = [
  ["GET", ""],
  ["GET", "/ehr_status"],
  ["GET", "/ehr_status/v1"],
  ["GET", "/versioned_ehr_status"],
  ["GET", "/versioned_ehr_status/revision_history"],
  ["GET", "/versioned_ehr_status/version"],
  ["GET", "/versioned_ehr_status/version/v1"],
  ["POST", "/composition"],
  ["GET", `/composition/${UID}`],
  ["PUT", `/composition/${UID}`],
  ["DELETE", `/composition/${UID}`],
  ["GET", `/versioned_composition/${VUID}`],
  ["GET", `/versioned_composition/${VUID}/revision_history`],
  ["GET", `/versioned_composition/${VUID}/version`],
  ["GET", `/versioned_composition/${VUID}/version/${UID}`],
  ["GET", "/directory"],
  ["GET", "/directory/v1"],
  ["GET", "/contribution/c1"],
  ["GET", "/tags"],
  ["GET", `/composition/${UID}/tags`],
  ["PUT", `/composition/${UID}/tags`],
  ["DELETE", `/composition/${UID}/tags/k`],
  ["GET", "/ehr_status/s1/tags"],
];

const send = (method: string, path: string, token: string, headers: Record<string, string> = {}) =>
  harness.call(method, path, {
    token,
    headers: { "Content-Type": "application/json", ...headers },
    ...(method === "POST" || method === "PUT" ? { body: CANONICAL } : {}),
  });

describe("a patient/ token reaches no other EHR by any path-based endpoint", () => {
  it.each(PATHS)("refuses %s {other EHR}%s with 403 and forwards nothing", async (method, rest) => {
    const token = await harness.token({ sub: "patient-01", scope: ALL, ehrId: STUB_EHR.active });
    const before = harness.stub.received.length;
    const response = await send(method, `${OTHER}${rest}`, token);
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
    expect(response.headers.get("www-authenticate")).toMatch(/scope="user\/composition-/);
    expect(harness.stub.received.length).toBe(before);
  });
});

describe("openehr-ehr-id and ehr_id are held to the EHR of the path", () => {
  const cases: readonly (readonly [string, string, Record<string, string>])[] = [
    [
      "the openehr-ehr-id header",
      `${EHR}/composition/${UID}`,
      { "openehr-ehr-id": STUB_EHR.notModifiable },
    ],
    ["an ehr_id query parameter", `${EHR}/composition/${UID}?ehr_id=${STUB_EHR.notModifiable}`, {}],
    [
      "an EHR_ID query parameter in another case",
      `${EHR}/directory?EHR_ID=${STUB_EHR.notModifiable}`,
      {},
    ],
  ];

  it.each(cases)(
    "refuses %s naming another EHR, for a patient/ token, with 400",
    async (_name, path, headers) => {
      const token = await harness.token({ sub: "patient-01", scope: ALL, ehrId: STUB_EHR.active });
      const before = harness.stub.received.length;
      const response = await send("GET", path, token, headers);
      expect(response.status).toBe(400);
      const challenge = response.headers.get("www-authenticate") ?? "";
      expect(challenge).toContain('error="invalid_request"');
      expect(challenge).not.toContain("scope=");
      expect(((await response.json()) as Record<string, string>)["error_description"]).toContain(
        "names another EHR than the path",
      );
      expect(harness.stub.received.length).toBe(before);
    },
  );

  it.each(cases)(
    "refuses %s naming another EHR, for a user/ token, with 400",
    async (_name, path, headers) => {
      const token = await harness.token({ scope: "user/composition-*.cruds" });
      const before = harness.stub.received.length;
      expect((await send("GET", path, token, headers)).status).toBe(400);
      expect(harness.stub.received.length).toBe(before);
    },
  );

  it("forwards a header and a parameter that name the EHR of the path", async () => {
    const token = await harness.token({ sub: "patient-01", scope: ALL, ehrId: STUB_EHR.active });
    const response = await send(
      "GET",
      `${EHR}/composition/${UID}?ehr_id=${STUB_EHR.active}`,
      token,
      {
        "openehr-ehr-id": STUB_EHR.active,
      },
    );
    expect(response.status).toBe(200);
  });
});
