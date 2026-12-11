// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { EHR_1, EHR_2 } from "../../../tests/fixtures/launch-options";
import { testPeople } from "../../../tests/fixtures/people";
import e2eFixture from "../../../tests/fixtures/pickers-fixture.json";
import { launchFixtureSchema } from "../fixture/schema";
import { peopleFromFixture, unlistedPatientSub, unlistedPractitionerSub } from "./people";

// The fixture's user ids: the alphabet of the launch fixture schema.
const FIXTURE_ID = /^[a-z0-9-]{1,64}$/;

describe("the sub of a signed-in user (OpenID Connect Core 1.0 §2, §5.7)", () => {
  it("is the fixture patient's id for a patient who signs in as a listed EHR", () => {
    expect(testPeople.subject("patient", EHR_1)).toBe("patient-01");
  });

  it("is a derived sub, never the ehrId, for an EHR the fixture lists no patient for", () => {
    const sub = testPeople.subject("patient", EHR_2);
    expect(sub).toBe(unlistedPatientSub(EHR_2));
    expect(sub).toMatch(/^patient:[A-Za-z0-9_-]{43}$/);
    expect(sub).not.toContain(EHR_2);
    expect(sub).not.toMatch(FIXTURE_ID);
  });

  it("derives the same sub for the same EHR and different ones for different EHRs", () => {
    expect(unlistedPatientSub(EHR_2)).toBe(unlistedPatientSub(EHR_2));
    expect(unlistedPatientSub(EHR_1)).not.toBe(unlistedPatientSub(EHR_2));
  });

  it("is the fixture practitioner's id for a listed practitioner", () => {
    expect(testPeople.subject("practitioner", "practitioner-01")).toBe("practitioner-01");
  });

  it("namespaces a practitioner the fixture does not list, so it never names a patient", () => {
    expect(testPeople.subject("practitioner", "patient-01")).toBe("practitioner:patient-01");
    expect(unlistedPractitionerSub("dr-typed")).not.toMatch(FIXTURE_ID);
  });
});

describe("the profile claims (OpenID Connect Core 1.0 §5.1)", () => {
  it("names a fixture patient", () => {
    expect(testPeople.profile("patient-01")).toEqual({
      name: "Lotte Brandsma",
      given_name: "Lotte",
      family_name: "Brandsma",
    });
  });

  it("names a fixture practitioner", () => {
    expect(testPeople.profile("practitioner-02")).toEqual({
      name: "Daan Leeuwerik",
      given_name: "Daan",
      family_name: "Leeuwerik",
    });
  });

  it("joins several given names with a space", () => {
    const fixture = launchFixtureSchema.parse(e2eFixture);
    const first = fixture.patients[0];
    if (first === undefined) throw new Error("the e2e fixture lists no patient");
    const people = peopleFromFixture({
      ...fixture,
      patients: [{ ...first, name: { given: ["Lotte", "Anna"], family: "Brandsma" } }],
    });
    expect(people.profile(first.id)).toEqual({
      name: "Lotte Anna Brandsma",
      given_name: "Lotte Anna",
      family_name: "Brandsma",
    });
  });

  it("names a deceased patient as any other", () => {
    expect(testPeople.profile("patient-12")).toEqual({
      name: "Sanne Kuipers",
      given_name: "Sanne",
      family_name: "Kuipers",
    });
    expect(testPeople.subject("patient", "abf59e1d-1a7c-4f8b-baaf-9e578dac6777")).toBe(
      "patient-12",
    );
  });

  it("leaves out given_name for a newborn name with no given name (§5.3.2)", () => {
    expect(testPeople.profile("patient-11")).toEqual({ name: "Bakker", family_name: "Bakker" });
  });

  it("puts a name prefix in name only", () => {
    const fixture = launchFixtureSchema.parse(e2eFixture);
    const first = fixture.patients[0];
    if (first === undefined) throw new Error("the e2e fixture lists no patient");
    const people = peopleFromFixture({
      ...fixture,
      patients: [{ ...first, name: { prefix: "Dr.", given: ["Lotte"], family: "Brandsma" } }],
    });
    expect(people.profile(first.id)).toEqual({
      name: "Dr. Lotte Brandsma",
      given_name: "Lotte",
      family_name: "Brandsma",
    });
  });

  it("is undefined for a derived sub or an id the fixture does not list", () => {
    expect(testPeople.profile(unlistedPatientSub(EHR_2))).toBeUndefined();
    expect(testPeople.profile("practitioner:dr-typed")).toBeUndefined();
    expect(testPeople.profile("practitioner-99")).toBeUndefined();
  });
});

describe("isPatient (P6)", () => {
  it("tells a listed or unlisted patient from a practitioner", () => {
    expect(testPeople.isPatient("patient-01")).toBe(true);
    expect(testPeople.isPatient(unlistedPatientSub(EHR_2))).toBe(true);
    expect(testPeople.isPatient("practitioner-01")).toBe(false);
    expect(testPeople.isPatient(unlistedPractitionerSub("p9"))).toBe(false);
  });
});

describe("the sub of a patient on a CDR the developer named (E10, #42)", () => {
  const CDR_A = "https://cdr.example.test/openehr/rest/v1";
  const CDR_B = "https://other.example.org/openehr/rest/v1";

  it("includes the CDR's identity, so one ehr_id on two CDRs is two subjects", () => {
    const a = testPeople.subject("patient", EHR_1, CDR_A);
    const b = testPeople.subject("patient", EHR_1, CDR_B);
    expect(a).not.toBe(b);
    expect(a).toBe(unlistedPatientSub(EHR_1, CDR_A));
  });

  it("never maps an ehr_id of a remote CDR to a fixture patient", () => {
    expect(testPeople.subject("patient", EHR_1)).toBe("patient-01");
    expect(testPeople.subject("patient", EHR_1, CDR_A)).not.toBe("patient-01");
    expect(testPeople.subject("patient", EHR_1, CDR_A)).not.toBe(unlistedPatientSub(EHR_1));
  });

  it("is stable for the same CDR and ehr_id, and reads as a patient", () => {
    const sub = testPeople.subject("patient", EHR_2, CDR_A);
    expect(testPeople.subject("patient", EHR_2, CDR_A)).toBe(sub);
    expect(testPeople.isPatient(sub)).toBe(true);
  });
});
