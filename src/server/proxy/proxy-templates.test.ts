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
const VITALS_ID = STUB_COMPOSITION.vitals.split("::")[0] ?? "";
const VS = "Vital%20signs";
const PL = "Problem%20list";
const FLAT = "application/openehr.wt.flat+json";
const FLAT_BODY = JSON.stringify({ "vital_signs/language|code": "en" });
const CANONICAL = (template: string) =>
  JSON.stringify({ _type: "COMPOSITION", archetype_details: { template_id: { value: template } } });

describe("the template id of a composition write (ITS-REST 1.1.0, openehr-template-id)", () => {
  const create = async (headers: Record<string, string>, body: string, query = "") => {
    const token = await harness.token({ scope: `user/composition-${VS}.c` });
    const before = harness.stub.received.length;
    const response = await harness.call("POST", `${EHR}/composition${query}`, {
      token,
      headers,
      body,
    });
    return { response, forwarded: harness.stub.received.length - before };
  };
  const expectRefusal = async (
    outcome: { response: Response; forwarded: number },
    scope: string,
    description: string,
  ) => {
    expect(outcome.response.status).toBe(403);
    const challenge = outcome.response.headers.get("www-authenticate") ?? "";
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain(`scope="${scope}"`);
    const body: Record<string, string> = await outcome.response.json();
    expect(body["scope"]).toBe(scope);
    expect(body["error_description"]).toContain(description);
    expect(outcome.forwarded).toBe(0);
  };

  it("refuses canonical XML naming another template under a header that names a covered one", async () => {
    const xml = `<composition><archetype_details><template_id><value>${STUB_TEMPLATE.problems}</value></template_id></archetype_details></composition>`;
    await expectRefusal(
      await create(
        { "Content-Type": "application/xml", "openehr-template-id": STUB_TEMPLATE.vitals },
        xml,
      ),
      "user/composition-*.c",
      "application/xml body is not parsed",
    );
  });

  it("refuses openehr-template-id and openehr-template_id that differ", async () => {
    await expectRefusal(
      await create(
        {
          "Content-Type": FLAT,
          "openehr-template-id": STUB_TEMPLATE.vitals,
          "openehr-template_id": STUB_TEMPLATE.problems,
        },
        FLAT_BODY,
      ),
      "user/composition-*.c",
      "name different templates",
    );
  });

  it("refuses a deprecated openehr-template_id alone that differs from the canonical body", async () => {
    await expectRefusal(
      await create(
        { "Content-Type": "application/json", "openehr-template_id": STUB_TEMPLATE.problems },
        CANONICAL(STUB_TEMPLATE.vitals),
      ),
      "user/composition-*.c",
      "another template than the body",
    );
  });

  it("refuses a simplified format body without openehr-template-id", async () => {
    await expectRefusal(
      await create({ "Content-Type": FLAT }, FLAT_BODY),
      "user/composition-*.c",
      "needs openehr-template-id",
    );
  });

  it("refuses a templateId query parameter naming a template the scope does not cover", async () => {
    await expectRefusal(
      await create(
        { "Content-Type": FLAT, "openehr-template-id": STUB_TEMPLATE.vitals },
        FLAT_BODY,
        `?templateId=${PL}`,
      ),
      `user/composition-${PL}.c`,
      STUB_TEMPLATE.problems,
    );
  });

  it("refuses a template_id query parameter the same way", async () => {
    await expectRefusal(
      await create(
        { "Content-Type": "application/json" },
        CANONICAL(STUB_TEMPLATE.vitals),
        `?template_id=${PL}`,
      ),
      `user/composition-${PL}.c`,
      STUB_TEMPLATE.problems,
    );
  });

  it.each([
    [
      "a repeated value",
      `{"archetype_details":{"template_id":{"value":"${STUB_TEMPLATE.vitals}","value":"${STUB_TEMPLATE.problems}"}}}`,
    ],
    [
      "a case variant of template_id",
      `{"archetype_details":{"template_id":{"value":"${STUB_TEMPLATE.vitals}"},"Template_Id":{"value":"${STUB_TEMPLATE.problems}"}}}`,
    ],
    [
      "a repeated archetype_details",
      `{"archetype_details":{"template_id":{"value":"${STUB_TEMPLATE.problems}"}},"archetype_details":{"template_id":{"value":"${STUB_TEMPLATE.vitals}"}}}`,
    ],
    [
      "an escaped key that repeats value",
      `{"archetype_details":{"template_id":{"value":"${STUB_TEMPLATE.vitals}","VALU\\u0045":"${STUB_TEMPLATE.problems}"}}}`,
    ],
  ])(
    "refuses a canonical JSON body with %s (RFC 8259 §4), naming composition-*.c",
    async (_, body) => {
      await expectRefusal(
        await create({ "Content-Type": "application/json" }, body),
        "user/composition-*.c",
        "repeats archetype_details, template_id or value",
      );
    },
  );

  it.each(["TemplateId", "TEMPLATE_ID", "templateid"])(
    "refuses a case variant %s of the template query names, naming composition-*.c",
    async (name) => {
      await expectRefusal(
        await create(
          { "Content-Type": "application/json" },
          CANONICAL(STUB_TEMPLATE.vitals),
          `?${name}=${PL}`,
        ),
        "user/composition-*.c",
        `the query parameter ${name} is a case variant`,
      );
    },
  );

  it("forwards a canonical body whose value keys repeat only in different objects", async () => {
    const body = JSON.stringify({
      name: { value: "x" },
      archetype_details: { template_id: { value: STUB_TEMPLATE.vitals } },
      items: [{ value: 1 }, { value: 2 }],
    });
    const outcome = await create({ "Content-Type": "application/json" }, body);
    expect(outcome.response.status).toBe(201);
    expect(outcome.forwarded).toBe(1);
  });

  it("forwards a deprecated openehr-template_id alone for a simplified format body", async () => {
    const outcome = await create(
      { "Content-Type": FLAT, "openehr-template_id": STUB_TEMPLATE.vitals },
      FLAT_BODY,
    );
    expect(outcome.response.status).toBe(201);
    expect(outcome.forwarded).toBe(1);
  });
});

describe("a version of a versioned composition", () => {
  const PROBLEMS = encodeURIComponent(STUB_COMPOSITION.problems);

  it("answers 404 for a version of another versioned object, and forwards nothing", async () => {
    const token = await harness.token({ scope: "user/composition-*.r" });
    const before = harness.stub.received.length;
    const response = await harness.call(
      "GET",
      `${EHR}/versioned_composition/${VITALS_ID}/version/${PROBLEMS}`,
      { token },
    );
    expect(response.status).toBe(404);
    expect(((await response.json()) as Record<string, string>)["error_description"]).toContain(
      "is not a version of",
    );
    expect(harness.stub.received.length).toBe(before);
  });

  it.each([
    ["GET composition", `${EHR}/composition/${VITALS_ID}`],
    ["GET a versioned composition version", `${EHR}/versioned_composition/${VITALS_ID}/version`],
  ])(
    "refuses %s at version_at_time under a template pattern, naming composition-*.r",
    async (_, path) => {
      const token = await harness.token({ scope: `user/composition-${VS}.r` });
      const before = harness.stub.received.length;
      const response = await harness.call("GET", `${path}?version_at_time=2026-12-01T00:00:00Z`, {
        token,
      });
      expect(response.status).toBe(403);
      expect(response.headers.get("www-authenticate")).toContain('scope="user/composition-*.r"');
      expect(harness.stub.received.length).toBe(before);
    },
  );

  it("forwards a read at version_at_time under composition-*.r", async () => {
    const token = await harness.token({ scope: "user/composition-*.r" });
    const response = await harness.call(
      "GET",
      `${EHR}/composition/${VITALS_ID}?version_at_time=2026-12-01T00:00:00Z`,
      { token },
    );
    expect(response.status).toBe(200);
  });
});
