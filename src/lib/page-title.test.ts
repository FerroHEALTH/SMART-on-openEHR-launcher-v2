// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { APP_NAME, pageTitle } from "./page-title";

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
