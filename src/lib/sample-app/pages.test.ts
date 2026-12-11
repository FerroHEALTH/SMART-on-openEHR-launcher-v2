// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { pageGroups, pageTitleOf, SAMPLE_PAGES, sampleAppSearchSchema } from "./pages";

describe("the sample app's pages", () => {
  it("reads the page from the URL", () => {
    expect(sampleAppSearchSchema.parse({ page: "access-token" })).toEqual({ page: "access-token" });
  });

  it("opens the overview when the URL names no page or an unknown one", () => {
    expect(sampleAppSearchSchema.parse({})).toEqual({ page: "overview" });
    expect(sampleAppSearchSchema.parse({ page: "<script>" })).toEqual({ page: "overview" });
    expect(sampleAppSearchSchema.parse({ page: 3 })).toEqual({ page: "overview" });
  });

  it("groups the menu as Tokens, Context and Server after the two top pages", () => {
    expect(pageGroups().map((group) => group.label)).toEqual([
      undefined,
      "Tokens",
      "Context",
      "Server",
    ]);
    expect(pageGroups().flatMap((group) => group.pages)).toEqual([...SAMPLE_PAGES]);
  });

  it("names each page", () => {
    expect(pageTitleOf("try-api")).toBe("Try the API");
    expect(pageTitleOf("cdr")).toBe("CDR");
  });
});
