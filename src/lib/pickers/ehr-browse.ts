// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { formatPersonName, type PatientDisplay, type PatientSex, type PickerEhr } from "./types";

/** The age bands of the EHR picker's age filter. */
export const AGE_BANDS = ["any", "0-17", "18-64", "65+"] as const;

/** One age band. */
export type AgeBand = (typeof AGE_BANDS)[number];

/** The values of the EHR picker's status filter. */
export const STATUS_FILTERS = [
  "any",
  "takes-writes",
  "not-queryable",
  "not-modifiable",
  "missing",
] as const;

/** One status filter. */
export type StatusFilter = (typeof STATUS_FILTERS)[number];

/** The values of the EHR picker's vital status filter. */
export const VITAL_FILTERS = ["any", "living", "deceased"] as const;

/** One vital status filter. */
export type VitalFilter = (typeof VITAL_FILTERS)[number];

/** The search and filters of the EHR picker. */
export interface EhrFilters {
  readonly query: string;
  readonly sex: PatientSex | "any";
  readonly age: AgeBand;
  readonly vital: VitalFilter;
  readonly status: StatusFilter;
}

/** The filters that match every EHR. */
export const NO_FILTERS: EhrFilters = {
  query: "",
  sex: "any",
  age: "any",
  vital: "any",
  status: "any",
};

/** The columns the EHR picker sorts by. */
export type EhrSortKey = "name" | "age";

/** A sort column and its direction. */
export interface EhrSort {
  readonly key: EhrSortKey;
  readonly direction: "ascending" | "descending";
}

/** The default order: by family name, ascending. */
export const DEFAULT_SORT: EhrSort = { key: "name", direction: "ascending" };

/**
 * Returns the age in whole years on a day, from a `YYYY-MM-DD` birth date.
 *
 * @param today - The day to count to, as `YYYY-MM-DD`.
 */
export function ageOn(birthDate: string, today: string): number {
  const [by = 0, bm = 0, bd = 0] = birthDate.split("-").map(Number);
  const [ty = 0, tm = 0, td = 0] = today.split("-").map(Number);
  const hadBirthday = tm > bm || (tm === bm && td >= bd);
  return ty - by - (hadBirthday ? 0 : 1);
}

const DAY_MS = 86_400_000;

function utcDay(day: string): number {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

/** Returns the `YYYY-MM-DD` day that lies a number of days before another. */
export function daysBefore(day: string, days: number): string {
  return new Date(utcDay(day) - days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Returns an age on a day from a `YYYY-MM-DD` birth date, in whole years, whole months and days.
 *
 * @param on - The day to count to, as `YYYY-MM-DD`: today, or the death date.
 */
export function agePartsOn(
  birthDate: string,
  on: string,
): { years: number; months: number; days: number } {
  const [by = 0, bm = 0, bd = 0] = birthDate.split("-").map(Number);
  const [ty = 0, tm = 0, td = 0] = on.split("-").map(Number);
  return {
    years: ageOn(birthDate, on),
    months: (ty - by) * 12 + (tm - bm) - (td < bd ? 1 : 0),
    days: Math.round((utcDay(on) - utcDay(birthDate)) / DAY_MS),
  };
}

/** Answers whether an age falls in a band. */
export function inAgeBand(age: number, band: AgeBand): boolean {
  switch (band) {
    case "any":
      return true;
    case "0-17":
      return age <= 17;
    case "18-64":
      return age >= 18 && age <= 64;
    case "65+":
      return age >= 65;
  }
}

/** Answers whether an EHR's state matches a status filter. */
export function hasStatus(ehr: PickerEhr, status: StatusFilter): boolean {
  const { state } = ehr;
  switch (status) {
    case "any":
      return true;
    case "missing":
      return state.kind === "missing";
    case "takes-writes":
      return state.kind === "present" && state.isModifiable === true;
    case "not-queryable":
      return state.kind === "present" && state.isQueryable === false;
    case "not-modifiable":
      return state.kind === "present" && state.isModifiable === false;
  }
}

/** Answers whether an EHR's patient matches a vital status filter. */
export function hasVitalStatus(ehr: PickerEhr, vital: VitalFilter): boolean {
  switch (vital) {
    case "any":
      return true;
    case "living":
      return ehr.display !== null && ehr.display.deceasedDate === null;
    case "deceased":
      return ehr.display !== null && ehr.display.deceasedDate !== null;
  }
}

// Letters that carry their stroke or ligature in the code point, so NFD leaves them whole.
const UNSPLIT_LETTERS: Readonly<Record<string, string>> = {
  ł: "l",
  ø: "o",
  đ: "d",
  ħ: "h",
  ı: "i",
  ß: "ss",
  æ: "ae",
  œ: "oe",
};

/**
 * Folds text for search: lower case, with diacritics removed, so "dvorak" finds "Dvořák" and
 * "lukasz" finds "Łukasz".
 */
export function foldForSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[łøđħıßæœ]/g, (letter) => UNSPLIT_LETTERS[letter] ?? letter);
}

/** Answers whether an EHR matches the search text: a part of the name or the id, or the start of the `ehr_id`. */
export function matchesQuery(ehr: PickerEhr, query: string): boolean {
  const needle = foldForSearch(query.trim());
  if (needle === "") {
    return true;
  }
  if (ehr.ehrId.startsWith(needle)) {
    return true;
  }
  if (ehr.display === null) {
    return false;
  }
  return (
    foldForSearch(formatPersonName(ehr.display.name)).includes(needle) ||
    ehr.display.userId.includes(needle)
  );
}

/**
 * Filters EHRs by the search and the filters. An EHR without display data matches a sex, an age
 * or a vital status filter only when it is `any`. A deceased patient's age band is their age at
 * death.
 */
export function filterEhrs(ehrs: readonly PickerEhr[], filters: EhrFilters): PickerEhr[] {
  return ehrs.filter((ehr) => {
    if (
      !matchesQuery(ehr, filters.query) ||
      !hasStatus(ehr, filters.status) ||
      !hasVitalStatus(ehr, filters.vital)
    ) {
      return false;
    }
    if (filters.sex !== "any" && ehr.display?.sex !== filters.sex) {
      return false;
    }
    return (
      filters.age === "any" || (ehr.display !== null && inAgeBand(ehr.display.age, filters.age))
    );
  });
}

/** Answers whether any filter or the search is set. */
export function hasFilters(filters: EhrFilters): boolean {
  return (
    filters.query.trim() !== "" ||
    filters.sex !== "any" ||
    filters.age !== "any" ||
    filters.vital !== "any" ||
    filters.status !== "any"
  );
}

// NOTE: no specification governs this: our own design. Names sort by the English collation of
// Unicode (CLDR root order), so "Dvořák" sorts with "Dv" and case does not decide the order.
const NAME_COLLATOR = new Intl.Collator("en", { sensitivity: "base" });

function compareNames(a: PatientDisplay, b: PatientDisplay): number {
  return (
    NAME_COLLATOR.compare(a.name.family, b.name.family) ||
    NAME_COLLATOR.compare(a.name.given.join(" "), b.name.given.join(" "))
  );
}

/**
 * Sorts EHRs by a column. EHRs without display data sort after the others in both directions,
 * by `ehr_id`.
 */
export function sortEhrs(ehrs: readonly PickerEhr[], sort: EhrSort): PickerEhr[] {
  const sign = sort.direction === "ascending" ? 1 : -1;
  return [...ehrs].sort((a, b) => {
    if (a.display === null || b.display === null) {
      if (a.display !== null) return -1;
      if (b.display !== null) return 1;
      return a.ehrId.localeCompare(b.ehrId);
    }
    const order =
      sort.key === "age"
        ? a.display.ageDays - b.display.ageDays
        : compareNames(a.display, b.display);
    return order === 0 ? a.ehrId.localeCompare(b.ehrId) : sign * order;
  });
}

/** The rows of one page, and the page count (at least 1). */
export function pageOf<T>(
  rows: readonly T[],
  page: number,
  size: number,
): { rows: T[]; pages: number; page: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const current = Math.min(Math.max(1, page), pages);
  return { rows: rows.slice((current - 1) * size, current * size), pages, page: current };
}

/** The first characters of an `ehr_id`, as the picker shows it. */
export function shortEhrId(ehrId: string): string {
  return ehrId.slice(0, 8);
}
