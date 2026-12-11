// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProxyHarness, type ProxyHarness } from "../../../tests/fixtures/proxy-harness";
import { STUB_EHR } from "../../../tests/fixtures/stub-cdr";

let harness: ProxyHarness;

beforeAll(async () => {
  harness = await createProxyHarness();
});

afterAll(() => harness.close());

const EHR = `/ehr/${STUB_EHR.active}`;
const OTHER = `/ehr/${STUB_EHR.notModifiable}`;
const VS = "Vital%20signs";

describe("a patient signed in as the user (P6)", () => {
  const patientToken = (scope: string) => harness.token({ sub: "patient-01", scope });

  it("reaches their own EHR through user/ scopes", async () => {
    const token = await patientToken("user/composition-*.r");
    expect((await harness.call("GET", `${EHR}/directory`, { token })).status).toBe(200);
  });

  it("does not reach another EHR through user/ scopes", async () => {
    const token = await patientToken("user/composition-*.r");
    expect((await harness.call("GET", `${OTHER}/directory`, { token })).status).toBe(403);
  });

  it("does not run AQL through user/ scopes", async () => {
    const token = await patientToken("user/aql-*.s");
    expect((await harness.call("GET", "/query/aql?q=SELECT%201", { token })).status).toBe(403);
  });

  it("still reads template definitions through user/ scopes", async () => {
    const token = await patientToken(`user/template-${VS}.r`);
    expect((await harness.call("GET", `/definition/template/adl1.4/${VS}`, { token })).status).toBe(
      200,
    );
  });
});
