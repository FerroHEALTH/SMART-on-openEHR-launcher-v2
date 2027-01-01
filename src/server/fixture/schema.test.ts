// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import bundled from "../../../fixtures/ferroehr-sandbox.json";
import e2eFixture from "../../../tests/fixtures/pickers-fixture.json";
import { describeFixtureIssues, launchFixtureSchema } from "./schema";

const SCHEMA_FILE = resolve(import.meta.dirname, "../../../fixtures/launch-fixture.schema.json");

// The launch set of the public sandbox CDR: patients 1 to 8 (FerroHEALTH/FerroEHR#7453), 9 to
// 24 (FerroHEALTH/FerroEHR#7502) and 25 (FerroHEALTH/FerroEHR#8892), as FerroEHR's
// deploy/hosted/README.md lists them.
const LAUNCH_SET = [
  "c89b7177-a5be-41bd-9d4f-92815ff2b310",
  "b6833da7-6206-498f-a240-bd009ebe7a0a",
  "76bfd316-b226-4878-8992-ebedb523a30c",
  "e98a9dd6-b070-47ee-a3e2-3623c5487ae5",
  "2c35cf40-1a2f-4e70-8000-9266903068bf",
  "ae2f92cf-9c6d-40ae-997f-8945e1f2f544",
  "a00d80bb-6181-4ead-8705-d18b6d1f2a37",
  "7c3c2bae-3e73-4ac2-b6b0-400e5253869b",
  "db0394cf-fc69-49b3-9b5b-c809c40cb000",
  "6c9de875-fa7e-425a-91ae-33f291959c78",
  "5a1da249-e9eb-4fd8-9cc4-8c3e5346315d",
  "3b060451-90c5-47f8-b208-56822a985484",
  "6923de7f-c33c-4b6c-82a0-a5456ce4ce53",
  "8594199e-84b1-49fa-8332-495fcb01acbb",
  "30b3e81a-a2aa-4a75-8cbb-7cd4ffdc627e",
  "5a47dd01-e12e-482a-b85c-bac7eea74c28",
  "8450b281-55ea-40df-8480-ca15bf58aa27",
  "23218589-4c63-4c8d-a0d7-2a169d8f915d",
  "c2e08020-daf6-4c58-91d4-dc6d7711ae0f",
  "4de5eb7b-c820-4c77-92a0-d263bb12453a",
  "9be7ca0d-f722-4952-b4a9-9ed4e3bb467c",
  "82f031e7-089e-4d12-aecc-24eec0bd66b9",
  "abf59e1d-1a7c-4f8b-baaf-9e578dac6777",
  "5fc5f732-8441-42e4-aaf3-3a4001a6a037",
  "391cfa59-887c-4b17-9d7c-228bc73dc5cb",
];

const minimal = () => ({
  version: 1,
  synthetic: true,
  description: "A test fixture",
  cdr: { ehrDiscovery: "fixture" },
  patients: [
    {
      ehrId: LAUNCH_SET[0],
      id: "patient-01",
      name: { given: ["Ada"], family: "Example" },
      birthDate: "1970-01-01",
      sex: "female",
    },
  ],
  practitioners: [
    { id: "practitioner-01", name: { given: ["Bo"], family: "Example" }, role: "Nurse" },
  ],
});

function issues(value: unknown): string {
  const parsed = launchFixtureSchema.safeParse(value);
  if (parsed.success) {
    throw new Error("expected the fixture to be refused");
  }
  return describeFixtureIssues(parsed.error);
}

describe("the bundled fixture", () => {
  it("is a valid launch fixture", () => {
    expect(launchFixtureSchema.safeParse(bundled).success).toBe(true);
  });

  it("names exactly the 25 EHRs of the public sandbox's launch set", () => {
    const fixture = launchFixtureSchema.parse(bundled);
    expect(fixture.patients.map((patient) => patient.ehrId)).toEqual(LAUNCH_SET);
  });

  it("notes the not-queryable patient 7 and the not-modifiable patient 8", () => {
    const fixture = launchFixtureSchema.parse(bundled);
    expect(fixture.patients[6]?.note).toContain("A population query leaves this EHR out");
    expect(fixture.patients[7]?.note).toContain("The CDR refuses writes");
  });

  it("notes that the CDR refuses writes to the deceased patient-22", () => {
    const fixture = launchFixtureSchema.parse(bundled);
    const patient = fixture.patients.find((entry) => entry.id === "patient-22");
    expect(patient?.note).toBe("Deceased: the CDR refuses writes to this EHR");
  });

  it("gives the three deceased patients their death dates (FerroHEALTH/FerroEHR#7502)", () => {
    const fixture = launchFixtureSchema.parse(bundled);
    const deaths = fixture.patients
      .filter((patient) => patient.deceasedDate !== undefined)
      .map((patient) => [patient.id, patient.birthDate, patient.deceasedDate]);
    expect(deaths).toEqual([
      ["patient-21", "1948-04-03", "2026-11-27"],
      ["patient-22", "1931-12-02", "2009-03-15"],
      ["patient-23", "2025-01-10", "2025-03-28"],
    ]);
  });

  it("counts the newborn's and the infant's birth dates back from today", () => {
    const fixture = launchFixtureSchema.parse(bundled);
    const relative = fixture.patients
      .filter((patient) => patient.birthDaysAgo !== undefined)
      .map((patient) => [patient.id, patient.birthDaysAgo, patient.name.given]);
    expect(relative).toEqual([
      ["patient-09", 9, []],
      ["patient-10", 214, ["Daan"]],
    ]);
  });

  it("gives every patient a unique id and no identifier to patient 20", () => {
    const fixture = launchFixtureSchema.parse(bundled);
    expect(fixture.patients.find((p) => p.id === "patient-20")?.identifier).toBeUndefined();
    expect(fixture.patients.find((p) => p.id === "patient-24")?.sex).toBe("unknown");
  });

  it("says that patient 25 is no person but the generated examples (FerroHEALTH/FerroEHR#8892)", () => {
    const fixture = launchFixtureSchema.parse(bundled);
    const patient = fixture.patients.find((entry) => entry.id === "patient-25");
    expect(patient?.note).toBe("No person: the generated example of every template");
  });

  it("is the e2e fixture's format too", () => {
    expect(launchFixtureSchema.safeParse(e2eFixture).success).toBe(true);
  });
});

describe("launchFixtureSchema", () => {
  it("defaults the episodes path to episodes and the episode labels to none", () => {
    const fixture = launchFixtureSchema.parse(minimal());
    expect(fixture.cdr.episodesPath).toBe("episodes");
    expect(fixture.episodes).toEqual([]);
  });

  it("refuses a fixture that is not marked synthetic", () => {
    expect(issues({ ...minimal(), synthetic: false })).toContain("synthetic: must be true");
  });

  it("refuses another version", () => {
    expect(issues({ ...minimal(), version: 2 })).toContain("version: must be 1");
  });

  it("refuses a member it does not know", () => {
    expect(issues({ ...minimal(), extra: 1 })).toContain("extra");
  });

  it("refuses an ehrId that is not a UUID", () => {
    const fixture = minimal();
    fixture.patients[0] = { ...fixture.patients[0], ehrId: "patient-1" } as never;
    expect(issues(fixture)).toContain("patients.0.ehrId");
  });

  it("refuses a repeated ehrId", () => {
    const fixture = minimal();
    const first = fixture.patients[0];
    fixture.patients.push({ ...first, id: "patient-02" } as never);
    expect(issues(fixture)).toContain(`patients.1.ehrId: repeats the ehrId ${LAUNCH_SET[0]}`);
  });

  it("refuses a user id a patient and a practitioner share (OpenID Connect Core 1.0 §2)", () => {
    const fixture = minimal();
    fixture.practitioners[0] = { ...fixture.practitioners[0], id: "patient-01" } as never;
    expect(issues(fixture)).toContain("practitioners.0.id: repeats the user id patient-01");
  });

  it("refuses a birth date that is not YYYY-MM-DD", () => {
    const fixture = minimal();
    fixture.patients[0] = { ...fixture.patients[0], birthDate: "17-04-1961" } as never;
    expect(issues(fixture)).toContain(
      "patients.0.birthDate: must be a date in the form YYYY-MM-DD",
    );
  });

  it("refuses a name with a control character", () => {
    const fixture = minimal();
    fixture.patients[0] = {
      ...fixture.patients[0],
      name: { given: ["Ada"], family: "Ex\nample" },
    } as never;
    expect(issues(fixture)).toContain("patients.0.name.family: must be one line of text");
  });

  it("refuses a fixture with no practitioner", () => {
    expect(issues({ ...minimal(), practitioners: [] })).toContain(
      "practitioners: must list at least one practitioner",
    );
  });

  it("refuses an episodes path with a leading slash", () => {
    expect(
      issues({ ...minimal(), cdr: { ehrDiscovery: "aql", episodesPath: "/episodes" } }),
    ).toContain("cdr.episodesPath");
  });

  it("refuses an episode outside the episodes folder", () => {
    const episodes = [{ ehrId: LAUNCH_SET[0], episodeId: "summaries/one", label: "One" }];
    expect(issues({ ...minimal(), episodes })).toContain(
      "episodes.0.episodeId: must be a sub-folder of the episodes path, such as episodes/episode-1",
    );
  });

  it("refuses an episode nested below an episode folder", () => {
    const episodes = [{ ehrId: LAUNCH_SET[0], episodeId: "episodes/a/b", label: "Deep" }];
    expect(issues({ ...minimal(), episodes })).toContain("episodes.0.episodeId");
  });

  it("refuses a repeated episode", () => {
    const episode = { ehrId: LAUNCH_SET[0], episodeId: "episodes/episode-1", label: "One" };
    expect(issues({ ...minimal(), episodes: [episode, episode] })).toContain(
      "episodes.1: repeats the episode episodes/episode-1",
    );
  });

  it("takes a newborn name with no given name, a prefix, other names and the new fields", () => {
    const fixture = minimal();
    fixture.patients[0] = {
      ...fixture.patients[0],
      name: { prefix: "Dr.", given: [], family: "Example" },
      otherNames: [{ use: "maiden", family: "Before" }],
      identifier: { system: "urn:oid:2.999.7.3", value: "DEMO-000001" },
      language: "nl-NL",
      tags: ["newborn", "no-given-name"],
    } as never;
    expect(launchFixtureSchema.safeParse(fixture).success).toBe(true);
  });

  it("still refuses a practitioner with no given name", () => {
    const fixture = minimal();
    fixture.practitioners[0] = {
      ...fixture.practitioners[0],
      name: { given: [], family: "Example" },
    } as never;
    expect(issues(fixture)).toContain(
      "practitioners.0.name.given: must hold at least one given name",
    );
  });

  it("takes a birth date counted back from today", () => {
    const fixture = minimal();
    const { birthDate: _, ...rest } = fixture.patients[0] ?? {};
    fixture.patients[0] = { ...rest, birthDaysAgo: 9 } as never;
    expect(launchFixtureSchema.safeParse(fixture).success).toBe(true);
  });

  it("refuses both birthDate and birthDaysAgo", () => {
    const fixture = minimal();
    fixture.patients[0] = { ...fixture.patients[0], birthDaysAgo: 9 } as never;
    expect(issues(fixture)).toContain("patients.0: must give exactly one of birthDate");
  });

  it("refuses a patient with neither birthDate nor birthDaysAgo", () => {
    const fixture = minimal();
    const { birthDate: _, ...rest } = fixture.patients[0] ?? {};
    fixture.patients[0] = rest as never;
    expect(issues(fixture)).toContain("patients.0: must give exactly one of birthDate");
  });

  it.each([-1, 1.5, 54_788])("refuses birthDaysAgo %s", (days) => {
    const fixture = minimal();
    const { birthDate: _, ...rest } = fixture.patients[0] ?? {};
    fixture.patients[0] = { ...rest, birthDaysAgo: days } as never;
    expect(issues(fixture)).toContain(
      "patients.0.birthDaysAgo: must be a whole number of days from 0 to 54787",
    );
  });

  it("takes a death date on the birth date and after it", () => {
    for (const deceasedDate of ["1970-01-01", "2009-03-15"]) {
      const fixture = minimal();
      fixture.patients[0] = { ...fixture.patients[0], deceasedDate } as never;
      expect(launchFixtureSchema.safeParse(fixture).success).toBe(true);
    }
  });

  it("refuses a death date before the birth date", () => {
    const fixture = minimal();
    fixture.patients[0] = { ...fixture.patients[0], deceasedDate: "1969-12-31" } as never;
    expect(issues(fixture)).toContain(
      "patients.0.deceasedDate: must be on or after the birthDate 1970-01-01",
    );
  });

  it("refuses a death date that is not YYYY-MM-DD", () => {
    const fixture = minimal();
    fixture.patients[0] = { ...fixture.patients[0], deceasedDate: "2009-02-30" } as never;
    expect(issues(fixture)).toContain(
      "patients.0.deceasedDate: must be a date in the form YYYY-MM-DD",
    );
  });

  it("refuses a death date beside a birth date counted back from today", () => {
    const fixture = minimal();
    const { birthDate: _, ...rest } = fixture.patients[0] ?? {};
    fixture.patients[0] = { ...rest, birthDaysAgo: 9, deceasedDate: "2026-12-10" } as never;
    expect(issues(fixture)).toContain("patients.0.deceasedDate: needs a fixed birthDate");
  });

  it.each(["", "1nl", "x", "nl_NL", "nl-", "nl-abcdefghi", "en-a", "de-1996-1996"])(
    "refuses the language tag %j (BCP 47)",
    (tag) => {
      const fixture = minimal();
      fixture.patients[0] = { ...fixture.patients[0], language: tag } as never;
      expect(issues(fixture)).toContain("patients.0.language: must be a BCP 47 language tag");
    },
  );

  it("refuses an other name with a use FHIR NameUse does not define", () => {
    const fixture = minimal();
    fixture.patients[0] = {
      ...fixture.patients[0],
      otherNames: [{ use: "birth", family: "Before" }],
    } as never;
    expect(issues(fixture)).toContain("patients.0.otherNames.0.use");
  });

  it("refuses an unknown member of an identifier", () => {
    const fixture = minimal();
    fixture.patients[0] = {
      ...fixture.patients[0],
      identifier: { system: "urn:oid:2.999.7.3", value: "DEMO-1", type: "MRN" },
    } as never;
    expect(issues(fixture)).toContain("patients.0.identifier");
  });

  it("refuses a tag outside a-z, 0-9 and -, and a repeated tag", () => {
    const fixture = minimal();
    fixture.patients[0] = { ...fixture.patients[0], tags: ["Deceased"] } as never;
    expect(issues(fixture)).toContain("patients.0.tags.0: must be 1 to 32 characters");
    const repeated = minimal();
    repeated.patients[0] = { ...repeated.patients[0], tags: ["deceased", "deceased"] } as never;
    expect(issues(repeated)).toContain("patients.0.tags.1: repeats the tag deceased");
  });

  it("names the root when the value is not an object", () => {
    expect(issues("nope")).toMatch(/^\(root\): /);
  });
});

describe("fixtures/launch-fixture.schema.json", () => {
  it("is the JSON Schema of launchFixtureSchema (set UPDATE_FIXTURE_SCHEMA=1 to rewrite it)", async () => {
    const generated = z.toJSONSchema(launchFixtureSchema, { io: "input", unrepresentable: "any" });
    if (process.env["UPDATE_FIXTURE_SCHEMA"] === "1") {
      await writeFile(SCHEMA_FILE, `${JSON.stringify(generated, null, 2)}\n`);
    }
    const committed: unknown = JSON.parse(await readFile(SCHEMA_FILE, "utf8"));
    expect(committed).toEqual(generated);
  });
});
