// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  DEFAULT_BROWSE,
  type EhrBrowse,
  ehrBrowseParams,
  isBrowseParam,
  nextSort,
  parseEhrBrowse,
} from "./ehr-browse-params";

describe("parseEhrBrowse", () => {
  it("reads no parameters as the default browse state", () => {
    expect(parseEhrBrowse(new URLSearchParams())).toEqual({ ok: true, value: DEFAULT_BROWSE });
  });

  it("treats an empty parameter as absent", () => {
    expect(parseEhrBrowse(new URLSearchParams("ehr_query=&ehr_sex="))).toEqual({
      ok: true,
      value: DEFAULT_BROWSE,
    });
  });

  it("reads every parameter", () => {
    const parsed = parseEhrBrowse(
      new URLSearchParams(
        "ehr_query=teun&ehr_sex=male&ehr_age=65%2B&ehr_vital=deceased&ehr_status=not-modifiable&ehr_sort=-age&ehr_page=2",
      ),
    );
    expect(parsed).toEqual({
      ok: true,
      value: {
        filters: {
          query: "teun",
          sex: "male",
          age: "65+",
          vital: "deceased",
          status: "not-modifiable",
        },
        sort: { key: "age", direction: "descending" },
        page: 2,
      },
    });
  });

  it("names each parameter whose value the picker does not offer", () => {
    expect(parseEhrBrowse(new URLSearchParams("ehr_sex=x&ehr_page=0"))).toEqual({
      ok: false,
      error: "ehr_sex, ehr_page",
    });
    expect(parseEhrBrowse(new URLSearchParams("ehr_vital=dead"))).toEqual({
      ok: false,
      error: "ehr_vital",
    });
  });

  it("refuses a search longer than 200 characters", () => {
    expect(parseEhrBrowse(new URLSearchParams({ ehr_query: "a".repeat(201) })).ok).toBe(false);
  });
});

describe("ehrBrowseParams", () => {
  it("writes nothing for the default state", () => {
    expect(ehrBrowseParams(DEFAULT_BROWSE)).toEqual([]);
  });

  it("round-trips through parseEhrBrowse", () => {
    const browse: EhrBrowse = {
      filters: {
        query: "lotte",
        sex: "female",
        age: "18-64",
        vital: "deceased",
        status: "missing",
      },
      sort: { key: "name", direction: "descending" },
      page: 3,
    };
    const parsed = parseEhrBrowse(new URLSearchParams(ehrBrowseParams(browse)));
    expect(parsed).toEqual({ ok: true, value: browse });
  });
});

describe("isBrowseParam and nextSort", () => {
  it("knows the browse parameters only", () => {
    expect(isBrowseParam("ehr_page")).toBe(true);
    expect(isBrowseParam("state")).toBe(false);
  });

  it("sorts a new column ascending and flips the current one", () => {
    const byName = DEFAULT_BROWSE.sort;
    expect(nextSort(byName, "age")).toEqual({ key: "age", direction: "ascending" });
    expect(nextSort(byName, "name")).toEqual({ key: "name", direction: "descending" });
    expect(nextSort({ key: "name", direction: "descending" }, "name")).toEqual(byName);
  });
});
