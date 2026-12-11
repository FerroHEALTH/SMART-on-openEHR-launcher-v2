// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { err, ok, type Result } from "../result";
import {
  AGE_BANDS,
  DEFAULT_SORT,
  type EhrFilters,
  type EhrSort,
  NO_FILTERS,
  STATUS_FILTERS,
  VITAL_FILTERS,
} from "./ehr-browse";

/** The search, filters, sort and page of an EHR list that pages on the server. */
export interface EhrBrowse {
  readonly filters: EhrFilters;
  readonly sort: EhrSort;
  readonly page: number;
}

/** The browse state of a list shown for the first time. */
export const DEFAULT_BROWSE: EhrBrowse = { filters: NO_FILTERS, sort: DEFAULT_SORT, page: 1 };

/**
 * The query parameters that carry an {@link EhrBrowse}. Each starts with `ehr_`, so none can be
 * mistaken for an authorize parameter (RFC 6749 §3.1 ignores unknown parameters).
 */
export const EHR_BROWSE_PARAMS = {
  query: "ehr_query",
  sex: "ehr_sex",
  age: "ehr_age",
  vital: "ehr_vital",
  status: "ehr_status",
  sort: "ehr_sort",
  page: "ehr_page",
} as const;

const SORT_VALUES = ["name", "-name", "age", "-age"] as const;

const browseSchema = z.strictObject({
  ehr_query: z.string().max(200).default(""),
  ehr_sex: z.enum(["any", "female", "male", "other", "unknown"]).default("any"),
  ehr_age: z.enum(AGE_BANDS).default("any"),
  ehr_vital: z.enum(VITAL_FILTERS).default("any"),
  ehr_status: z.enum(STATUS_FILTERS).default("any"),
  ehr_sort: z.enum(SORT_VALUES).default("name"),
  ehr_page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Tells whether a query parameter is one of {@link EHR_BROWSE_PARAMS}. */
export function isBrowseParam(name: string): boolean {
  return Object.values<string>(EHR_BROWSE_PARAMS).includes(name);
}

/**
 * Reads the browse state from query parameters; a parameter that is absent or empty keeps its
 * default, and a value the picker does not offer is refused with the parameter it was sent in.
 */
export function parseEhrBrowse(search: URLSearchParams): Result<EhrBrowse, string> {
  const sent: Record<string, string> = {};
  for (const name of Object.values(EHR_BROWSE_PARAMS)) {
    const value = search.get(name);
    if (value !== null && value !== "") sent[name] = value;
  }
  const parsed = browseSchema.safeParse(sent);
  if (!parsed.success) {
    const names = parsed.error.issues.map((issue) => String(issue.path[0] ?? "")).join(", ");
    return err(names);
  }
  const value = parsed.data;
  const sort = value.ehr_sort;
  return ok({
    filters: {
      query: value.ehr_query,
      sex: value.ehr_sex,
      age: value.ehr_age,
      vital: value.ehr_vital,
      status: value.ehr_status,
    },
    sort: {
      key: sort.endsWith("age") ? "age" : "name",
      direction: sort.startsWith("-") ? "descending" : "ascending",
    },
    page: value.ehr_page,
  });
}

/**
 * Writes the browse state as query parameters, leaving out every value that is the default, so
 * {@link parseEhrBrowse} reads it back unchanged.
 */
export function ehrBrowseParams(browse: EhrBrowse): [string, string][] {
  const { filters, sort, page } = browse;
  const out: [string, string][] = [];
  if (filters.query.trim() !== "") out.push([EHR_BROWSE_PARAMS.query, filters.query.trim()]);
  if (filters.sex !== "any") out.push([EHR_BROWSE_PARAMS.sex, filters.sex]);
  if (filters.age !== "any") out.push([EHR_BROWSE_PARAMS.age, filters.age]);
  if (filters.vital !== "any") out.push([EHR_BROWSE_PARAMS.vital, filters.vital]);
  if (filters.status !== "any") out.push([EHR_BROWSE_PARAMS.status, filters.status]);
  if (sort.key !== DEFAULT_SORT.key || sort.direction !== DEFAULT_SORT.direction) {
    out.push([EHR_BROWSE_PARAMS.sort, `${sort.direction === "descending" ? "-" : ""}${sort.key}`]);
  }
  if (page !== 1) out.push([EHR_BROWSE_PARAMS.page, String(page)]);
  return out;
}

/** Returns the sort a column header link sets: ascending first, then the other direction. */
export function nextSort(current: EhrSort, key: EhrSort["key"]): EhrSort {
  return current.key === key
    ? { key, direction: current.direction === "ascending" ? "descending" : "ascending" }
    : { key, direction: "ascending" };
}
