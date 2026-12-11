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

// The launch set of the public sandbox CDR (FerroHEALTH/FerroEHR#7453, deploy/hosted/README.md).
const LAUNCH_SET = [
  "c89b7177-a5be-41bd-9d4f-92815ff2b310",
  "b6833da7-6206-498f-a240-bd009ebe7a0a",
  "76bfd316-b226-4878-8992-ebedb523a30c",
  "e98a9dd6-b070-47ee-a3e2-3623c5487ae5",
  "2c35cf40-1a2f-4e70-8000-9266903068bf",
  "ae2f92cf-9c6d-40ae-997f-8945e1f2f544",
  "a00d80bb-6181-4ead-8705-d18b6d1f2a37",
  "7c3c2bae-3e73-4ac2-b6b0-400e5253869b",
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

  it("names exactly the eight EHRs of the public sandbox's launch set", () => {
    const fixture = launchFixtureSchema.parse(bundled);
    expect(fixture.patients.map((patient) => patient.ehrId)).toEqual(LAUNCH_SET);
  });

  it("notes the not-queryable patient 7 and the not-modifiable patient 8", () => {
    const fixture = launchFixtureSchema.parse(bundled);
    expect(fixture.patients[6]?.note).toContain("not queryable");
    expect(fixture.patients[7]?.note).toContain("not modifiable");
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
