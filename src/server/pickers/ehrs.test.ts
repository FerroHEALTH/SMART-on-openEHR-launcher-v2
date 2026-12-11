// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import bundled from "../../../fixtures/ferroehr-sandbox.json";
import e2eFixture from "../../../tests/fixtures/pickers-fixture.json";
import {
  basicAuthorization,
  createStubCdr,
  STUB_EHR,
  type StubCdr,
  stubCdrFetch,
} from "../../../tests/fixtures/stub-cdr";
import { type EhrId, ehrIdSchema } from "../../lib/launch/ids";
import { type CdrClient, createCdrClient, type Fetch } from "../cdr/client";
import { CdrCredential } from "../cdr/config";
import { fixedClock } from "../clock";
import { type FixturePatient, type LaunchFixture, launchFixtureSchema } from "../fixture/schema";
import {
  checkEhr,
  DISCOVERY_LIMIT,
  listEhrs,
  patientBirthDate,
  REMOTE_DISCOVERY_LIMIT,
  readNamedEhrs,
  serverDay,
} from "./ehrs";

const BASE = "http://cdr.example.test/rest/openehr/v1";
const AUTH = basicAuthorization("launcher", "pw");
const fixture = launchFixtureSchema.parse(e2eFixture);
const withMode = (ehrDiscovery: "fixture" | "aql" | "both"): LaunchFixture => ({
  ...fixture,
  cdr: { ...fixture.cdr, ehrDiscovery },
});
const id = (value: string): EhrId => ehrIdSchema.parse(value);

function stubClient(arm?: (stub: StubCdr) => void, authorization = AUTH): CdrClient {
  const stub = createStubCdr(AUTH);
  arm?.(stub);
  return createCdrClient(
    {
      baseUrl: BASE,
      credential: new CdrCredential(authorization, "CDR_PASSWORD"),
      requestTimeoutMs: 1000,
    },
    stubCdrFetch(stub, BASE),
  );
}

const fetchAnswering = (body: unknown): CdrClient =>
  createCdrClient(
    { baseUrl: BASE, credential: null, requestTimeoutMs: 1000 },
    (async () => new Response(JSON.stringify(body), { status: 200 })) satisfies Fetch,
  );

describe("serverDay", () => {
  it("is the UTC day of the server clock", () => {
    expect(serverDay(fixedClock(Date.UTC(2026, 3, 17, 23, 59, 59) / 1000))).toBe("2026-04-17");
  });
});

describe("listEhrs", () => {
  it("gives each patient an age in whole years on the server's day and the fixture's user id", async () => {
    const onBirthday = fixedClock(Date.UTC(2026, 3, 17) / 1000);
    const dayBefore = fixedClock(Date.UTC(2026, 3, 16) / 1000);
    const [on, before] = await Promise.all([
      listEhrs(stubClient(), withMode("fixture"), onBirthday),
      listEhrs(stubClient(), withMode("fixture"), dayBefore),
    ]);
    if (!on.ok || !before.ok) throw new Error("the list failed");
    expect(on.ehrs[0]?.display).toMatchObject({ birthDate: "1961-04-17", age: 65 });
    expect(before.ehrs[0]?.display?.age).toBe(64);
    expect(on.ehrs[0]?.display?.userId).toMatch(/^patient-/);
  });

  it("counts a newborn's birth date back from the server's day, so it stays 9 days old", async () => {
    for (const day of [Date.UTC(2026, 11, 11), Date.UTC(2027, 0, 3)]) {
      const result = await listEhrs(stubClient(), withMode("fixture"), fixedClock(day / 1000));
      if (!result.ok) throw new Error(result.problem.message);
      const newborn = result.ehrs.find((ehr) => ehr.ehrId === STUB_EHR.newborn)?.display;
      expect(newborn).toMatchObject({ age: 0, ageMonths: 0, ageDays: 9, deceasedDate: null });
      expect(newborn?.name.given).toEqual([]);
    }
    const result = await listEhrs(
      stubClient(),
      withMode("fixture"),
      fixedClock(Date.UTC(2027, 0, 3) / 1000),
    );
    if (!result.ok) throw new Error(result.problem.message);
    const newborn = result.ehrs.find((ehr) => ehr.ehrId === STUB_EHR.newborn);
    expect(newborn?.display?.birthDate).toBe("2026-12-25");
  });

  it("gives a deceased patient the age at death and the death date, whatever the day", async () => {
    const result = await listEhrs(
      stubClient(),
      withMode("fixture"),
      fixedClock(Date.UTC(2026, 11, 11) / 1000),
    );
    if (!result.ok) throw new Error(result.problem.message);
    const infant = result.ehrs.find((ehr) => ehr.ehrId === STUB_EHR.deceasedInfant);
    expect(infant?.display).toMatchObject({
      birthDate: "2025-01-10",
      deceasedDate: "2025-03-28",
      age: 0,
      ageMonths: 2,
      ageDays: 77,
    });
    const longAgo = result.ehrs.find((ehr) => ehr.ehrId === STUB_EHR.deceasedLongAgo);
    expect(longAgo?.display).toMatchObject({ deceasedDate: "2009-03-15", age: 77 });
    expect(longAgo?.state).toMatchObject({ kind: "present", isModifiable: false });
  });

  it("shows the bundled fixture's EHRs the CDR does not hold yet as missing, never fewer rows", async () => {
    const sandbox = launchFixtureSchema.parse(bundled);
    // The stub holds six of the 24, as a CDR that runs a FerroEHR release without #7502 would
    // hold only some of the launch set.
    const held = new Set<string>([
      STUB_EHR.active,
      STUB_EHR.notQueryable,
      STUB_EHR.notModifiable,
      STUB_EHR.newborn,
      STUB_EHR.deceasedInfant,
      STUB_EHR.deceasedLongAgo,
    ]);
    const result = await listEhrs(stubClient(), {
      ...sandbox,
      cdr: { ...sandbox.cdr, ehrDiscovery: "fixture" },
    });
    if (!result.ok) throw new Error(result.problem.message);
    expect(result.ehrs).toHaveLength(24);
    for (const ehr of result.ehrs) {
      expect(ehr.display).not.toBeNull();
      if (held.has(ehr.ehrId)) {
        expect(ehr.state.kind).toBe("present");
      } else {
        expect(ehr.state).toEqual({
          kind: "missing",
          detail: `The CDR answered 404 Not Found to GET /ehr/${ehr.ehrId}.`,
        });
      }
    }
    expect(result.ehrs.filter((ehr) => ehr.state.kind === "missing")).toHaveLength(18);
  });

  it("lists the fixture's EHRs with their EHR_STATUS flags, then the EHRs AQL found", async () => {
    const result = await listEhrs(stubClient(), withMode("both"));
    if (!result.ok) throw new Error(result.problem.message);
    expect(result.ehrs.map((ehr) => [ehr.ehrId, ehr.source])).toEqual([
      [STUB_EHR.active, "fixture"],
      [STUB_EHR.notQueryable, "fixture"],
      [STUB_EHR.notModifiable, "fixture"],
      [STUB_EHR.missing, "fixture"],
      [STUB_EHR.markup, "fixture"],
      [STUB_EHR.newborn, "fixture"],
      [STUB_EHR.deceasedInfant, "fixture"],
      [STUB_EHR.deceasedLongAgo, "fixture"],
      [STUB_EHR.discovered, "aql"],
    ]);
    expect(result.ehrs[1]?.state).toMatchObject({ isQueryable: false, isModifiable: true });
    expect(result.ehrs[2]?.state).toMatchObject({ isQueryable: true, isModifiable: false });
    expect(result.ehrs[0]?.display?.name.family).toBe("Brandsma");
    expect(result.discovery).toEqual({
      mode: "both",
      outcome: { ok: true, found: 7, limit: DISCOVERY_LIMIT, truncated: false },
    });
  });

  it("keeps a fixture EHR the CDR does not hold as missing, with the CDR's answer", async () => {
    const result = await listEhrs(stubClient(), withMode("fixture"));
    if (!result.ok) throw new Error(result.problem.message);
    expect(result.ehrs.find((ehr) => ehr.ehrId === STUB_EHR.missing)?.state).toEqual({
      kind: "missing",
      detail: `The CDR answered 404 Not Found to GET /ehr/${STUB_EHR.missing}.`,
    });
    expect(result.discovery).toEqual({ mode: "fixture" });
  });

  it("marks an EHR found by AQL as queryable, with modifiable not read (RM EHR IM §4.8.5)", async () => {
    const result = await listEhrs(stubClient(), withMode("aql"));
    if (!result.ok) throw new Error(result.problem.message);
    expect(result.ehrs.every((ehr) => ehr.source === "aql")).toBe(true);
    expect(result.ehrs.map((ehr) => ehr.ehrId)).not.toContain(STUB_EHR.notQueryable);
    expect(result.ehrs[0]?.state).toEqual({
      kind: "present",
      isQueryable: true,
      isModifiable: null,
      timeCreated: "2026-12-11T00:07:42.96714Z",
    });
    expect(result.ehrs[0]?.display?.name.family).toBe("Brandsma");
  });

  it("never turns a refused credential into an empty list", async () => {
    const result = await listEhrs(stubClient(undefined, "Basic wrong"), withMode("both"));
    expect(result).toMatchObject({ ok: false, problem: { kind: "refused-credential" } });
  });

  it("never turns an unreachable CDR into an empty list", async () => {
    const client = createCdrClient(
      { baseUrl: BASE, credential: null, requestTimeoutMs: 1000 },
      async () => {
        throw new TypeError("fetch failed");
      },
    );
    expect(await listEhrs(client, withMode("both"))).toMatchObject({
      ok: false,
      problem: { kind: "unreachable" },
    });
  });

  it("reports a failed discovery beside the fixture's EHRs in both mode", async () => {
    const result = await listEhrs(
      stubClient((stub) => stub.failNext("/query/aql")),
      withMode("both"),
    );
    if (!result.ok) throw new Error(result.problem.message);
    expect(result.ehrs).toHaveLength(fixture.patients.length);
    expect(result.discovery).toMatchObject({
      mode: "both",
      outcome: { ok: false, problem: { kind: "unexpected-status" } },
    });
  });

  it("fails the list when discovery fails in aql mode", async () => {
    const result = await listEhrs(
      stubClient((stub) => stub.failNext("/query/aql")),
      withMode("aql"),
    );
    expect(result).toMatchObject({ ok: false, problem: { kind: "unexpected-status" } });
  });

  it("refuses a result set whose first column is not an ehr_id", async () => {
    const result = await listEhrs(fetchAnswering({ rows: [["not-a-uuid"]] }), withMode("aql"));
    expect(result).toMatchObject({ ok: false, problem: { kind: "malformed-response" } });
  });

  it("refuses an answer that is not a result set", async () => {
    const result = await listEhrs(fetchAnswering({ columns: [] }), withMode("aql"));
    expect(result).toMatchObject({
      ok: false,
      problem: {
        message:
          "The configured CDR answered POST /query/aql with JSON that is not an AQL result set.",
      },
    });
  });

  it("refuses a 204 where an EHR_STATUS belongs", async () => {
    const client = createCdrClient(
      { baseUrl: BASE, credential: null, requestTimeoutMs: 1000 },
      async (url) =>
        url.endsWith("/ehr_status")
          ? new Response(null, { status: 204 })
          : new Response('{"ehr_id":{"value":"x"}}', { status: 200 }),
    );
    expect(await listEhrs(client, withMode("fixture"))).toMatchObject({
      ok: false,
      problem: { kind: "malformed-response" },
    });
  });

  it(`lists at most ${DISCOVERY_LIMIT} discovered EHRs and says the list is cut`, async () => {
    const rows = Array.from({ length: DISCOVERY_LIMIT + 1 }, (_, index) => [
      `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    ]);
    const result = await listEhrs(fetchAnswering({ rows }), withMode("aql"));
    if (!result.ok) throw new Error(result.problem.message);
    expect(result.ehrs).toHaveLength(DISCOVERY_LIMIT);
    expect(result.discovery).toEqual({
      mode: "aql",
      outcome: { ok: true, found: DISCOVERY_LIMIT, limit: DISCOVERY_LIMIT, truncated: true },
    });
    expect(result.ehrs[0]?.state).toMatchObject({ timeCreated: null });
  });

  it(`lists at most ${REMOTE_DISCOVERY_LIMIT} EHRs of a remote CDR and says so (docs/architecture.md 3.12, R13)`, async () => {
    const rows = Array.from({ length: REMOTE_DISCOVERY_LIMIT + 1 }, (_, index) => [
      `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    ]);
    const result = await listEhrs(
      fetchAnswering({ rows }),
      withMode("aql"),
      fixedClock(1_800_000_000),
      {
        discoveryLimit: REMOTE_DISCOVERY_LIMIT,
      },
    );
    if (!result.ok) throw new Error(result.problem.message);
    expect(result.ehrs).toHaveLength(REMOTE_DISCOVERY_LIMIT);
    expect(result.discovery).toEqual({
      mode: "aql",
      outcome: {
        ok: true,
        found: REMOTE_DISCOVERY_LIMIT,
        limit: REMOTE_DISCOVERY_LIMIT,
        truncated: true,
      },
    });
  });
});

describe("patientBirthDate", () => {
  const patient = (birth: Partial<FixturePatient>): FixturePatient =>
    ({ ...fixture.patients[0], birthDate: undefined, ...birth }) as FixturePatient;

  it("keeps a fixed birth date", () => {
    expect(patientBirthDate(patient({ birthDate: "1961-04-17" }), "2026-12-11")).toBe("1961-04-17");
  });

  it("counts birthDaysAgo back from the day", () => {
    expect(patientBirthDate(patient({ birthDaysAgo: 214 }), "2026-12-11")).toBe("2026-05-11");
  });

  it("fails loud for a patient the schema would refuse", () => {
    expect(() => patientBirthDate(patient({}), "2026-12-11")).toThrow(
      "The fixture patient patient-01 has no birthDate and no birthDaysAgo.",
    );
  });
});

describe("checkEhr", () => {
  it("accepts an ehr_id the CDR holds, marked as typed by hand", async () => {
    const result = await checkEhr(stubClient(), fixture, id(STUB_EHR.typedOnly));
    expect(result).toMatchObject({
      ok: true,
      ehr: { ehrId: STUB_EHR.typedOnly, source: "typed", display: null },
    });
  });

  it("refuses an ehr_id the CDR does not hold, naming the id", async () => {
    const result = await checkEhr(stubClient(), fixture, id(STUB_EHR.missing));
    expect(result).toEqual({
      ok: false,
      problem: {
        kind: "not-found",
        message: `The configured CDR holds no EHR with ehr_id ${STUB_EHR.missing}. Check the id, or pick an EHR from the list.`,
      },
    });
  });

  it("reports a CDR failure", async () => {
    const result = await checkEhr(
      stubClient((stub) => stub.failNext("/ehr")),
      fixture,
      id(STUB_EHR.active),
    );
    expect(result).toMatchObject({ ok: false, problem: { kind: "unexpected-status" } });
  });
});

describe("readNamedEhrs", () => {
  it("reads the named EHRs in the options' order, with display data and state", async () => {
    const result = await readNamedEhrs(stubClient(), fixture, [
      id(STUB_EHR.notModifiable),
      id(STUB_EHR.discovered),
    ]);
    if (!result.ok) throw new Error(result.problem.message);
    expect(result.ehrs.map((ehr) => [ehr.ehrId, ehr.source])).toEqual([
      [STUB_EHR.notModifiable, "named"],
      [STUB_EHR.discovered, "named"],
    ]);
    expect(result.ehrs[0]?.display?.name.family).toBe("Velsink");
    expect(result.ehrs[1]?.display).toBeNull();
    expect(result.ehrs[0]?.state).toMatchObject({ isModifiable: false });
  });

  it("keeps a named EHR the CDR does not hold as missing", async () => {
    const result = await readNamedEhrs(stubClient(), fixture, [id(STUB_EHR.missing)]);
    if (!result.ok) throw new Error(result.problem.message);
    expect(result.ehrs[0]?.state.kind).toBe("missing");
  });

  it("never turns a CDR failure into an empty list", async () => {
    const result = await readNamedEhrs(
      stubClient((stub) => stub.failNext("/ehr")),
      fixture,
      [id(STUB_EHR.active)],
    );
    expect(result.ok).toBe(false);
  });
});
