// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ehrIdSchema } from "../launch/ids";
import {
  ageOn,
  agePartsOn,
  DEFAULT_SORT,
  daysBefore,
  filterEhrs,
  foldForSearch,
  hasFilters,
  hasStatus,
  hasVitalStatus,
  inAgeBand,
  matchesQuery,
  NO_FILTERS,
  pageOf,
  shortEhrId,
  sortEhrs,
} from "./ehr-browse";
import type { EhrState, PatientDisplay, PatientSex, PickerEhr } from "./types";

const present = (isQueryable: boolean | null, isModifiable: boolean | null): EhrState => ({
  kind: "present",
  isQueryable,
  isModifiable,
  timeCreated: null,
});

function display(
  given: string,
  family: string,
  age: number,
  sex: PatientSex,
  deceasedDate: string | null = null,
): PatientDisplay {
  return {
    userId: `patient-${family.toLowerCase()}`,
    name: { given: given === "" ? [] : [given], family },
    birthDate: "2000-01-01",
    deceasedDate,
    age,
    ageMonths: age * 12,
    ageDays: age * 365,
    sex,
    note: null,
  };
}

function ehr(
  id: string,
  shown: PatientDisplay | null,
  state: EhrState = present(true, true),
): PickerEhr {
  return { ehrId: ehrIdSchema.parse(id), source: "fixture", display: shown, state };
}

const lotte = ehr(
  "c89b7177-0000-4000-8000-000000000001",
  display("Lotte", "Brandsma", 65, "female"),
);
const joris = ehr(
  "a00d80bb-0000-4000-8000-000000000002",
  display("Joris", "Kalverda", 12, "male"),
  present(false, true),
);
const teun = ehr(
  "7c3c2bae-0000-4000-8000-000000000003",
  display("Teun", "Velsink", 80, "male"),
  present(true, false),
);
const gone = ehr("11111111-0000-4000-8000-000000000004", null, { kind: "missing", detail: "404" });
const found = ehr("22222222-0000-4000-8000-000000000005", null, present(true, null));
const all = [teun, gone, lotte, found, joris];

const cornelia = ehr(
  "82f031e7-0000-4000-8000-000000000006",
  display("Cornelia", "Dekker", 77, "female", "2009-03-15"),
  present(true, false),
);
const lukasz = ehr("5a47dd01-0000-4000-8000-000000000007", display("Łukasz", "Dvořák", 47, "male"));
const newborn: PickerEhr = {
  ...ehr("db0394cf-0000-4000-8000-000000000008", display("", "Bakker", 0, "female")),
};

describe("ageOn", () => {
  it("counts a birthday on the day itself", () => {
    expect(ageOn("1960-12-11", "2026-12-11")).toBe(66);
  });
  it("does not count a birthday one day ahead", () => {
    expect(ageOn("1960-12-12", "2026-12-11")).toBe(65);
  });
  it("does not count a birthday in a later month", () => {
    expect(ageOn("1960-12-01", "2026-11-30")).toBe(65);
  });
});

describe("agePartsOn", () => {
  it("counts a newborn in days and months (born 9 days ago)", () => {
    expect(agePartsOn("2026-12-02", "2026-12-11")).toEqual({ years: 0, months: 0, days: 9 });
  });
  it("counts an infant death in whole months (born 2025-01-10, died 2025-03-28)", () => {
    expect(agePartsOn("2025-01-10", "2025-03-28")).toEqual({ years: 0, months: 2, days: 77 });
  });
  it("does not count a month before its day", () => {
    expect(agePartsOn("2026-05-20", "2026-12-19").months).toBe(6);
    expect(agePartsOn("2026-05-20", "2026-12-20").months).toBe(7);
  });
  it("counts a 29 February birthday on 1 March in a common year", () => {
    expect(agePartsOn("1996-02-29", "2027-02-28").years).toBe(30);
    expect(agePartsOn("1996-02-29", "2027-03-01").years).toBe(31);
  });
  it("counts across a leap day in days", () => {
    expect(agePartsOn("2028-02-28", "2028-03-01").days).toBe(2);
  });
});

describe("daysBefore", () => {
  it("counts back across a month and a year", () => {
    expect(daysBefore("2026-12-11", 9)).toBe("2026-12-02");
    expect(daysBefore("2027-01-03", 214)).toBe("2026-06-03");
  });
  it("is the day itself for zero days", () => {
    expect(daysBefore("2026-12-11", 0)).toBe("2026-12-11");
  });
});

describe("inAgeBand", () => {
  it.each([
    [17, "0-17", true],
    [18, "0-17", false],
    [18, "18-64", true],
    [64, "18-64", true],
    [65, "18-64", false],
    [65, "65+", true],
    [64, "65+", false],
    [3, "any", true],
  ] as const)("puts %i in %s: %s", (age, band, expected) => {
    expect(inAgeBand(age, band)).toBe(expected);
  });
});

describe("hasStatus", () => {
  it("matches takes-writes only for a modifiable present EHR", () => {
    expect(all.filter((row) => hasStatus(row, "takes-writes"))).toEqual([lotte, joris]);
  });
  it("matches not-queryable, not-modifiable and missing", () => {
    expect(all.filter((row) => hasStatus(row, "not-queryable"))).toEqual([joris]);
    expect(all.filter((row) => hasStatus(row, "not-modifiable"))).toEqual([teun]);
    expect(all.filter((row) => hasStatus(row, "missing"))).toEqual([gone]);
  });
});

describe("hasVitalStatus", () => {
  it("tells a deceased patient from a living one", () => {
    expect([lotte, cornelia].filter((row) => hasVitalStatus(row, "deceased"))).toEqual([cornelia]);
    expect([lotte, cornelia].filter((row) => hasVitalStatus(row, "living"))).toEqual([lotte]);
    expect([lotte, cornelia].filter((row) => hasVitalStatus(row, "any"))).toEqual([
      lotte,
      cornelia,
    ]);
  });
  it("keeps an EHR without display data out of living and deceased", () => {
    expect(hasVitalStatus(found, "living")).toBe(false);
    expect(hasVitalStatus(found, "deceased")).toBe(false);
  });
});

describe("foldForSearch", () => {
  it("removes diacritics and folds the letters NFD keeps whole", () => {
    expect(foldForSearch("Łukasz Dvořák")).toBe("lukasz dvorak");
    expect(foldForSearch("Ørsted Straße Æbelø Œuvre")).toBe("orsted strasse aebelo oeuvre");
  });
  it("keeps a hyphen", () => {
    expect(foldForSearch("Anne-Marie")).toBe("anne-marie");
  });
});

describe("matchesQuery", () => {
  it("matches a name with diacritics typed with or without them", () => {
    expect(matchesQuery(lukasz, "dvořák")).toBe(true);
    expect(matchesQuery(lukasz, "Dvorak")).toBe(true);
    expect(matchesQuery(lukasz, "lukasz")).toBe(true);
    expect(matchesQuery(lukasz, "Łuk")).toBe(true);
  });
  it("matches a name with no given name by its family name", () => {
    expect(matchesQuery(newborn, "bakker")).toBe(true);
  });
  it("matches a part of the name, case ignored", () => {
    expect(matchesQuery(lotte, "brands")).toBe(true);
  });
  it("matches a part of the patient id", () => {
    expect(matchesQuery(lotte, "patient-brand")).toBe(true);
  });
  it("matches the start of the ehr_id but not its middle", () => {
    expect(matchesQuery(lotte, "c89b")).toBe(true);
    expect(matchesQuery(lotte, "7177")).toBe(false);
  });
  it("matches an EHR without display data only by its ehr_id", () => {
    expect(matchesQuery(found, "2222")).toBe(true);
    expect(matchesQuery(found, "lotte")).toBe(false);
  });
});

describe("filterEhrs", () => {
  it("returns every EHR with no filter", () => {
    expect(filterEhrs(all, NO_FILTERS)).toEqual(all);
  });
  it("keeps an EHR without display data out of a sex or age filter", () => {
    expect(filterEhrs(all, { ...NO_FILTERS, sex: "male" })).toEqual([teun, joris]);
    expect(filterEhrs(all, { ...NO_FILTERS, age: "65+" })).toEqual([teun, lotte]);
  });
  it("combines the filters", () => {
    expect(
      filterEhrs(all, {
        query: "",
        sex: "male",
        age: "0-17",
        vital: "living",
        status: "not-queryable",
      }),
    ).toEqual([joris]);
  });
  it("keeps a deceased patient in the age band of their age at death", () => {
    expect(filterEhrs([lotte, cornelia], { ...NO_FILTERS, age: "65+" })).toEqual([lotte, cornelia]);
    expect(filterEhrs([lotte, cornelia], { ...NO_FILTERS, vital: "deceased" })).toEqual([cornelia]);
  });
});

describe("hasFilters", () => {
  it("ignores a search of spaces only", () => {
    expect(hasFilters({ ...NO_FILTERS, query: "  " })).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, status: "missing" })).toBe(true);
    expect(hasFilters({ ...NO_FILTERS, vital: "living" })).toBe(true);
  });
});

describe("sortEhrs", () => {
  it("sorts by family name by default, EHRs without display data last", () => {
    expect(sortEhrs(all, DEFAULT_SORT)).toEqual([lotte, joris, teun, gone, found]);
  });
  it("sorts descending with EHRs without display data still last", () => {
    expect(sortEhrs(all, { key: "name", direction: "descending" })).toEqual([
      teun,
      joris,
      lotte,
      gone,
      found,
    ]);
  });
  it("sorts by age", () => {
    expect(sortEhrs(all, { key: "age", direction: "ascending" }).slice(0, 3)).toEqual([
      joris,
      lotte,
      teun,
    ]);
  });
  it("sorts a name with diacritics by its base letters, not after z", () => {
    const zoe = ehr("99999999-0000-4000-8000-000000000010", display("Zoë", "Zwart", 30, "female"));
    expect(sortEhrs([zoe, lukasz, cornelia], DEFAULT_SORT)).toEqual([cornelia, lukasz, zoe]);
  });
  it("sorts a lower-case family name prefix with the other names", () => {
    const vanDijk = ehr(
      "99999999-0000-4000-8000-000000000011",
      display("Anne-Marie", "van Dijk-Smit", 55, "female"),
    );
    expect(sortEhrs([teun, vanDijk], DEFAULT_SORT)).toEqual([vanDijk, teun]);
  });
  it("sorts a newborn before an infant of the same whole years by days", () => {
    const infant = ehr("99999999-0000-4000-8000-000000000012", {
      ...display("Daan", "Mulder", 0, "male"),
      ageMonths: 7,
      ageDays: 214,
    });
    const baby = ehr("99999999-0000-4000-8000-000000000013", {
      ...display("", "Bakker", 0, "female"),
      ageDays: 9,
    });
    expect(sortEhrs([infant, baby], { key: "age", direction: "ascending" })).toEqual([
      baby,
      infant,
    ]);
  });
  it("breaks a tie by ehr_id", () => {
    const twin = ehr(
      "00000000-0000-4000-8000-000000000009",
      display("Lotte", "Brandsma", 65, "female"),
    );
    expect(sortEhrs([lotte, twin], DEFAULT_SORT)).toEqual([twin, lotte]);
  });
});

describe("pageOf", () => {
  const rows = Array.from({ length: 23 }, (_, index) => index);
  it("cuts a page and counts the pages", () => {
    expect(pageOf(rows, 3, 10)).toEqual({ rows: [20, 21, 22], pages: 3, page: 3 });
  });
  it("clamps a page past the end and before the start", () => {
    expect(pageOf(rows, 9, 10).page).toBe(3);
    expect(pageOf(rows, 0, 10).page).toBe(1);
  });
  it("has one page when there are no rows", () => {
    expect(pageOf([], 1, 10)).toEqual({ rows: [], pages: 1, page: 1 });
  });
});

describe("shortEhrId", () => {
  it("keeps the first 8 characters", () => {
    expect(shortEhrId("c89b7177-0000-4000-8000-000000000001")).toBe("c89b7177");
  });
});
