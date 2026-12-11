// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProxyHarness, type ProxyHarness } from "../../../tests/fixtures/proxy-harness";
import { STUB_COMPOSITION, STUB_EHR, STUB_TEMPLATE } from "../../../tests/fixtures/stub-cdr";

let harness: ProxyHarness;

beforeAll(async () => {
  harness = await createProxyHarness();
});

afterAll(() => harness.close());

const EHR = `/ehr/${STUB_EHR.active}`;
const OTHER = `/ehr/${STUB_EHR.notModifiable}`;
const VITALS = encodeURIComponent(STUB_COMPOSITION.vitals);
const VITALS_ID = STUB_COMPOSITION.vitals.split("::")[0] ?? "";
const VS = "Vital%20signs";
const FLAT = "application/openehr.wt.flat+json";
const PL = "Problem%20list";
// The app's own requests carry it; the proxy's pre-flight reads never do.
const MARKER = "return=representation";
const appRequests = (from: number) =>
  harness.stub.received.slice(from).filter((request) => request.headers["prefer"] === MARKER);
const CANONICAL = (template: string) =>
  JSON.stringify({ _type: "COMPOSITION", archetype_details: { template_id: { value: template } } });

interface Row {
  readonly name: string;
  readonly method: string;
  readonly path: string;
  readonly allow: string;
  readonly deny: string;
  /** The `scope` attribute of the refusal. */
  readonly needed: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

const anyScope = (method: string, path: string, name: string): Row => ({
  name: `${name} (P1)`,
  method,
  path,
  allow: "user/aql-*.s",
  deny: "openid",
  needed: "user/composition-*.r",
});
const allCompositions = (path: string, name: string): Row => ({
  name,
  method: "GET",
  path,
  allow: "user/composition-*.r",
  deny: `user/composition-${VS}.r`,
  needed: "user/composition-*.r",
});
const oneComposition = (method: string, path: string, letter: string, name: string): Row => ({
  name,
  method,
  path,
  allow: `user/composition-${VS}.${letter}`,
  deny: `user/composition-${PL}.${letter}`,
  needed: `user/composition-${VS}.${letter}`,
});
const template = (path: string, id: string): Row => ({
  name: `GET ${path}`,
  method: "GET",
  path,
  allow: `user/template-${id}.r`,
  deny: `user/template-${PL}.r`,
  needed: `user/template-${id}.r`,
});

// NOTE: docs/architecture.md section 3.10 maps each ITS-REST 1.1.0 operation to a scope; one row
// per operation, each with a scope that covers it and one that does not.
const ROWS: readonly Row[] = [
  anyScope("GET", EHR, "GET /ehr/{ehr_id}"),
  anyScope("GET", `${EHR}/ehr_status`, "GET ehr_status"),
  anyScope("GET", `${EHR}/ehr_status/v1`, "GET ehr_status/{version_uid}"),
  anyScope("GET", `${EHR}/versioned_ehr_status`, "GET versioned_ehr_status"),
  anyScope("GET", `${EHR}/versioned_ehr_status/revision_history`, "GET its revision_history"),
  anyScope("GET", `${EHR}/versioned_ehr_status/version`, "GET its version"),
  anyScope("GET", `${EHR}/versioned_ehr_status/version/v1`, "GET its version/{version_uid}"),
  {
    name: "POST composition, a simplified format body with openehr-template-id",
    method: "POST",
    path: `${EHR}/composition`,
    headers: { "openehr-template-id": STUB_TEMPLATE.vitals, "Content-Type": FLAT },
    body: '{"vital_signs/language|code":"en"}',
    allow: `user/composition-${VS}.c`,
    deny: `user/composition-${PL}.c`,
    needed: `user/composition-${VS}.c`,
  },
  {
    name: "POST composition, template in a canonical JSON body",
    method: "POST",
    path: `${EHR}/composition`,
    headers: { "Content-Type": "application/json" },
    body: CANONICAL(STUB_TEMPLATE.vitals),
    allow: `user/composition-${VS}.c`,
    deny: `user/composition-${PL}.c`,
    needed: `user/composition-${VS}.c`,
  },
  {
    name: "POST composition with no readable template id",
    method: "POST",
    path: `${EHR}/composition`,
    headers: { "Content-Type": "application/xml" },
    body: "<composition/>",
    allow: "user/composition-*.c",
    deny: `user/composition-${VS}.c`,
    needed: "user/composition-*.c",
  },
  oneComposition("GET", `${EHR}/composition/${VITALS}`, "r", "GET composition (pre-flight)"),
  {
    ...oneComposition("PUT", `${EHR}/composition/${VITALS}`, "u", "PUT composition"),
    headers: { "Content-Type": "application/json" },
    body: CANONICAL(STUB_TEMPLATE.vitals),
  },
  {
    name: "PUT composition that changes the template to one the token does not cover",
    method: "PUT",
    path: `${EHR}/composition/${VITALS}`,
    headers: { "Content-Type": "application/json" },
    body: CANONICAL(STUB_TEMPLATE.problems),
    allow: `user/composition-${VS}.u user/composition-${PL}.u`,
    deny: `user/composition-${VS}.u`,
    needed: `user/composition-${PL}.u`,
  },
  oneComposition("DELETE", `${EHR}/composition/${VITALS}`, "d", "DELETE composition"),
  oneComposition(
    "GET",
    `${EHR}/versioned_composition/${VITALS_ID}`,
    "r",
    "GET versioned_composition",
  ),
  oneComposition(
    "GET",
    `${EHR}/versioned_composition/${VITALS_ID}/revision_history`,
    "r",
    "GET its revision_history",
  ),
  oneComposition(
    "GET",
    `${EHR}/versioned_composition/${VITALS_ID}/version`,
    "r",
    "GET its version",
  ),
  oneComposition(
    "GET",
    `${EHR}/versioned_composition/${VITALS_ID}/version/${VITALS}`,
    "r",
    "GET its version/{version_uid}",
  ),
  oneComposition("GET", `${EHR}/composition/${VITALS}/tags`, "r", "GET composition tags"),
  oneComposition("PUT", `${EHR}/composition/${VITALS}/tags`, "u", "PUT composition tags"),
  oneComposition("DELETE", `${EHR}/composition/${VITALS}/tags/k`, "u", "DELETE a composition tag"),
  allCompositions(`${EHR}/directory`, "GET directory"),
  allCompositions(`${EHR}/directory/v1`, "GET directory/{version_uid}"),
  allCompositions(`${EHR}/contribution/c1`, "GET contribution"),
  allCompositions(`${EHR}/tags`, "GET EHR tags"),
  allCompositions(`${EHR}/ehr_status/s1/tags`, "GET EHR_STATUS tags"),
  {
    name: "GET the ADL 1.4 template list (P7)",
    method: "GET",
    path: "/definition/template/adl1.4",
    allow: `user/template-${VS}.r`,
    deny: "user/composition-*.r",
    needed: "user/template-*.r",
  },
  { ...template(`/definition/template/adl1.4/${VS}`, VS) },
  { ...template(`/definition/template/adl1.4/${VS}/example`, VS) },
  { ...template(`/definition/template/adl2/${VS}`, VS) },
  { ...template(`/definition/template/adl2/${VS}/example`, VS) },
  { ...template(`/definition/template/adl2/${VS}/1.0.0`, VS) },
  {
    name: "POST a template upload (P4)",
    method: "POST",
    path: "/definition/template/adl1.4",
    headers: { "Content-Type": "application/xml" },
    body: "<template/>",
    allow: "user/template-*.c",
    deny: `user/template-${VS}.c`,
    needed: "user/template-*.c",
  },
  {
    name: "GET the stored query list (P7)",
    method: "GET",
    path: "/definition/query/org.example",
    allow: "user/aql-org.example::vitals.r",
    deny: "user/aql-*.s",
    needed: "user/aql-*.r",
  },
  {
    name: "GET a stored query definition",
    method: "GET",
    path: "/definition/query/org.example::vitals/1.0.0",
    allow: "user/aql-org.example::vitals.r",
    deny: "user/aql-org.example::problems.r",
    needed: "user/aql-org.example::vitals.r",
  },
  {
    name: "PUT an existing stored query needs u",
    method: "PUT",
    path: "/definition/query/org.example::vitals",
    body: "SELECT e FROM EHR e",
    allow: "user/aql-org.example::vitals.u",
    deny: "user/aql-org.example::vitals.c",
    needed: "user/aql-org.example::vitals.u",
  },
  {
    name: "PUT a new stored query needs c",
    method: "PUT",
    path: "/definition/query/org.example::new",
    body: "SELECT e FROM EHR e",
    allow: "user/aql-org.example::new.c",
    deny: "user/aql-org.example::new.u",
    needed: "user/aql-org.example::new.c",
  },
  {
    name: "PUT a stored query version needs c",
    method: "PUT",
    path: "/definition/query/org.example::vitals/2.0.0",
    body: "SELECT e FROM EHR e",
    allow: "user/aql-org.example::vitals.c",
    deny: "user/aql-org.example::vitals.u",
    needed: "user/aql-org.example::vitals.c",
  },
  ...["GET", "POST"].flatMap((method): Row[] => [
    {
      name: `${method} a stored query`,
      method,
      path: "/query/org.example::vitals",
      allow: "user/aql-org.example::vitals.s",
      deny: "user/aql-org.example::vitals.r",
      needed: "user/aql-org.example::vitals.s",
    },
    {
      name: `${method} a stored query version`,
      method,
      path: "/query/org.example::vitals/1.0.0",
      allow: "system/aql-org.example::*.s",
      deny: "system/aql-org.example::problems.s",
      needed: "system/aql-org.example::vitals.s",
    },
    {
      name: `${method} ad hoc AQL needs the literal aql-*`,
      method,
      path: "/query/aql",
      allow: "user/aql-*.s",
      deny: "user/aql-org.example::*.s",
      needed: "user/aql-*.s",
    },
  ]),
];

describe("every endpoint of the mapping (docs/architecture.md section 3.10)", () => {
  for (const row of ROWS) {
    it(`forwards ${row.name} with ${row.allow}`, async () => {
      const token = await harness.token({ scope: row.allow });
      const before = harness.stub.received.length;
      const response = await harness.call(row.method, row.path, {
        token,
        headers: { ...row.headers, Prefer: MARKER },
        ...(row.body === undefined ? {} : { body: row.body }),
      });
      expect(response.status).not.toBe(403);
      expect(appRequests(before).map((request) => request.method)).toEqual([row.method]);
    });

    it(`refuses ${row.name} with ${row.deny}: 403 insufficient_scope, scope ${row.needed} (RFC 6750 §3.1)`, async () => {
      const token = await harness.token({ scope: row.deny });
      const before = harness.stub.received.length;
      const response = await harness.call(row.method, row.path, {
        token,
        headers: { ...row.headers, Prefer: MARKER },
        ...(row.body === undefined ? {} : { body: row.body }),
      });
      expect(response.status).toBe(403);
      const challenge = response.headers.get("www-authenticate") ?? "";
      expect(challenge).toContain('error="insufficient_scope"');
      expect(challenge).toContain(`scope="${row.needed}"`);
      const body: Record<string, string> = await response.json();
      expect(body["scope"]).toBe(row.needed);
      expect(body["error_description"]).toContain(row.needed);
      expect(body["error_description"]).toContain(
        row.deny === "openid" ? "no resource scope" : row.deny,
      );
      expect(appRequests(before)).toEqual([]);
    });
  }
});

describe("operations no SMART on openEHR family names are refused (P1)", () => {
  it.each([
    ["POST", "/ehr"],
    ["GET", "/ehr?subject_id=1&subject_namespace=x"],
    ["PUT", EHR],
    ["PUT", `${EHR}/ehr_status`],
    ["POST", `${EHR}/directory`],
    ["PUT", `${EHR}/directory`],
    ["DELETE", `${EHR}/directory`],
    ["POST", `${EHR}/contribution`],
    ["PUT", `${EHR}/ehr_status/s1/tags`],
    ["DELETE", `${EHR}/ehr_status/s1/tags/k`],
    ["GET", "/demographic/party/p1"],
    ["POST", "/admin/ehr"],
  ])("refuses %s %s with 403 and no scope attribute", async (method, path) => {
    const token = await harness.token({ scope: "system/composition-*.cruds system/aql-*.cruds" });
    const before = harness.stub.received.length;
    const response = await harness.call(method, path, {
      token,
      ...(method === "GET" ? {} : { body: "{}" }),
    });
    expect(response.status).toBe(403);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).not.toContain("scope=");
    expect(((await response.json()) as Record<string, string>)["error_description"]).toContain(
      "no SMART on openEHR scope grants",
    );
    expect(harness.stub.received.length).toBe(before);
  });
});

describe("patient/ scopes reach only the EHR in context", () => {
  it("forwards a patient/ read of the EHR in context", async () => {
    const token = await harness.token({
      sub: "patient-01",
      scope: `patient/composition-${VS}.r`,
      ehrId: STUB_EHR.active,
    });
    expect((await harness.call("GET", `${EHR}/composition/${VITALS}`, { token })).status).toBe(200);
  });

  it("refuses the same read of another EHR, naming both EHRs and a user/ scope", async () => {
    const token = await harness.token({ scope: "patient/composition-*.r", ehrId: STUB_EHR.active });
    const response = await harness.call("GET", `${OTHER}/composition/${VITALS}`, { token });
    expect(response.status).toBe(403);
    const body: Record<string, string> = await response.json();
    expect(body["scope"]).toBe("user/composition-*.r");
    expect(body["error_description"]).toContain(STUB_EHR.active);
    expect(body["error_description"]).toContain(STUB_EHR.notModifiable);
  });

  it("refuses a P1 read of another EHR under patient/", async () => {
    const token = await harness.token({ scope: "patient/composition-*.r", ehrId: STUB_EHR.active });
    expect((await harness.call("GET", OTHER, { token })).status).toBe(403);
  });

  it("refuses patient/ AQL that does not parse (A1), naming patient/aql-*.s", async () => {
    const token = await harness.token({ scope: "patient/aql-*.rs", ehrId: STUB_EHR.active });
    const before = harness.stub.received.length;
    const response = await harness.call("GET", "/query/aql?q=SELECT%201", { token });
    expect(response.status).toBe(403);
    const body: Record<string, string> = await response.json();
    expect(body["scope"]).toBe("patient/aql-*.s");
    expect(response.headers.get("www-authenticate")).toContain('scope="patient/aql-*.s"');
    expect(body["error_description"]).toContain("EHR in context");
    expect(body["error_description"]).toContain("user/aql-*.s");
    expect(harness.stub.received.length).toBe(before);
  });

  it("refuses a patient/ stored query run whose text reads every EHR (A3)", async () => {
    const token = await harness.token({
      scope: "patient/aql-org.example::vitals.s",
      ehrId: STUB_EHR.active,
    });
    const response = await harness.call("GET", "/query/org.example::vitals", { token });
    expect(response.status).toBe(403);
    expect(((await response.json()) as Record<string, string>)["scope"]).toBe(
      "patient/aql-org.example::vitals.s",
    );
  });

  it("names patient/aql-*.s for AQL a token with an EHR in context holds no aql- scope for", async () => {
    const token = await harness.token({ scope: "patient/composition-*.r", ehrId: STUB_EHR.active });
    const before = harness.stub.received.length;
    const response = await harness.call("GET", "/query/aql?q=SELECT%201", { token });
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain('scope="patient/aql-*.s"');
    expect(harness.stub.received.length).toBe(before);
  });

  it("names user/aql-*.s for AQL a token without an EHR in context holds no aql- scope for", async () => {
    const token = await harness.token({ scope: "user/composition-*.r" });
    const response = await harness.call("GET", "/query/aql?q=SELECT%201", { token });
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toContain('scope="user/aql-*.s"');
  });
});
