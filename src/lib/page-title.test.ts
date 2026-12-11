// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { APP_NAME, matchedPageTitle, pageTitle } from "./page-title";

describe("pageTitle (WCAG 2.2 SC 2.4.2)", () => {
  it("is the launcher's name for the home page", () => {
    expect(pageTitle()).toBe("SMART on openEHR launcher");
  });

  it("names the page first, then the launcher", () => {
    expect(pageTitle("Launch")).toBe(`Launch · ${APP_NAME}`);
  });

  it("trims the page name", () => {
    expect(pageTitle("  Launch  ")).toBe(`Launch · ${APP_NAME}`);
  });

  it("treats a blank page name as the home page", () => {
    expect(pageTitle("   ")).toBe(APP_NAME);
  });
});

describe("matchedPageTitle (WCAG 2.2 SC 2.4.2)", () => {
  const ok = { status: "success" } as const;

  it("is the page's own title when every match loaded", () => {
    expect(matchedPageTitle([ok, ok], "Simulated EHR")).toBe(`Simulated EHR · ${APP_NAME}`);
  });

  it("is the home title for the home page", () => {
    expect(matchedPageTitle([ok, ok])).toBe(APP_NAME);
  });

  it("names the error page when a match failed, whatever the page's own name", () => {
    expect(matchedPageTitle([ok, { status: "error" }], "Simulated EHR")).toBe(
      `This page could not load · ${APP_NAME}`,
    );
  });

  it("names the not-found page for a match that threw notFound", () => {
    expect(matchedPageTitle([ok, { status: "notFound" }], "Simulated EHR")).toBe(
      `Page not found · ${APP_NAME}`,
    );
  });

  it("names the not-found page for an address no route serves", () => {
    expect(matchedPageTitle([{ status: "success", _notFound: true }])).toBe(
      `Page not found · ${APP_NAME}`,
    );
  });
});
