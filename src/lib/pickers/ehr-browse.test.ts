// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ehrIdSchema } from "../launch/ids";
import {
  ageOn,
  DEFAULT_SORT,
  filterEhrs,
  hasFilters,
  hasStatus,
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

function display(given: string, family: string, age: number, sex: PatientSex): PatientDisplay {
  return {
    userId: `patient-${family.toLowerCase()}`,
    name: { given: [given], family },
    birthDate: "2000-01-01",
    age,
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

describe("matchesQuery", () => {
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
      filterEhrs(all, { query: "", sex: "male", age: "0-17", status: "not-queryable" }),
    ).toEqual([joris]);
  });
});

describe("hasFilters", () => {
  it("ignores a search of spaces only", () => {
    expect(hasFilters({ ...NO_FILTERS, query: "  " })).toBe(false);
    expect(hasFilters({ ...NO_FILTERS, status: "missing" })).toBe(true);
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
