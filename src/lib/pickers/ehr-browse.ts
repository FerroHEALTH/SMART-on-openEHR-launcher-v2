// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { formatPersonName, type PatientSex, type PickerEhr } from "./types";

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

/** The search and filters of the EHR picker. */
export interface EhrFilters {
  readonly query: string;
  readonly sex: PatientSex | "any";
  readonly age: AgeBand;
  readonly status: StatusFilter;
}

/** The filters that match every EHR. */
export const NO_FILTERS: EhrFilters = { query: "", sex: "any", age: "any", status: "any" };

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

/** Answers whether an EHR matches the search text: a part of the name or the id, or the start of the `ehr_id`. */
export function matchesQuery(ehr: PickerEhr, query: string): boolean {
  const needle = query.trim().toLowerCase();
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
    formatPersonName(ehr.display.name).toLowerCase().includes(needle) ||
    ehr.display.userId.includes(needle)
  );
}

/**
 * Filters EHRs by the search and the filters. An EHR without display data matches a sex or an
 * age filter only when it is `any`.
 */
export function filterEhrs(ehrs: readonly PickerEhr[], filters: EhrFilters): PickerEhr[] {
  return ehrs.filter((ehr) => {
    if (!matchesQuery(ehr, filters.query) || !hasStatus(ehr, filters.status)) {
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
    filters.status !== "any"
  );
}

function sortName(ehr: PickerEhr): string {
  return ehr.display === null
    ? `￿${ehr.ehrId}`
    : `${ehr.display.name.family} ${ehr.display.name.given.join(" ")}`.toLowerCase();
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
      sort.key === "age" ? a.display.age - b.display.age : sortName(a).localeCompare(sortName(b));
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
