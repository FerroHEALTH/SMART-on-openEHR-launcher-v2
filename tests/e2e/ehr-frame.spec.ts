// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { FrameLocator, Page } from "@playwright/test";
import { chooseEpisode } from "../e2e-support/episode";
import { expect, test, waitForHydration } from "../e2e-support/hydration";
import { openSamplePage } from "../e2e-support/sample-app";
import { EHR_1 } from "../fixtures/launch-options";
import { STUB_EHR } from "../fixtures/stub-cdr";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const APP_TITLE = "App: Sample app";

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

/** Opens the launch form with the given search and launches the sample app into the simulated EHR. */
async function launchIntoFrame(page: Page, search: string): Promise<Page> {
  await page.goto(`/${search}`);
  await expect(page.getByRole("region", { name: "Launch" }).getByRole("status")).toContainText(
    "Practitioner EHR launch, open client.",
  );
  const opened = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Launch the sample app" }).click();
  const frame = await opened;
  await expect(frame).toHaveTitle(/^Simulated EHR · /);
  await waitForHydration(frame);
  return frame;
}

/** Signs in, allows the request and runs the ad-hoc AQL query inside the frame. */
async function runAppInFrame(app: FrameLocator) {
  await app.getByRole("radio", { name: /Maren Okafor/ }).check();
  await app.getByRole("button", { name: "Sign in" }).click();
  await app.getByRole("button", { name: "Allow" }).click();
  await chooseEpisode(app);
  await expect(app.getByRole("heading", { level: 1, name: "Sample app" })).toBeVisible();
  await waitForHydration(app);
  const calls = await openSamplePage(app, "Try the API");
  await calls.getByRole("button", { name: "Run the AQL query" }).click();
  await expect(calls.getByRole("status").filter({ hasText: /^Ad-hoc AQL query: / })).toHaveText(
    /^Ad-hoc AQL query: answered status 200 with \d+ rows?\.$/,
  );
  await expect(app.getByRole("table")).toContainText(STUB_EHR.active);
}

/** Opens the sample app's token response and returns the value it shows for one member. */
async function contextValue(app: FrameLocator, member: string) {
  const response = await openSamplePage(app, "Token response");
  return response
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${member}$`) })
    .locator("xpath=following-sibling::dd[1]");
}

test.describe("the simulated EHR frame (SMART App Launch 2.2, EHR launch)", () => {
  test("an embedded launch with the banner ends in an AQL result inside the frame", async ({
    page,
  }) => {
    const frame = await launchIntoFrame(
      page,
      "?simulateEhrFrame=true&practitionerIds=practitioner-01",
    );
    await expect(frame.getByRole("heading", { level: 1, name: "Simulated EHR" })).toBeVisible();
    await expect(
      frame.getByText(/^Sandbox: synthetic data, tokens signed with sandbox keys/),
    ).toBeVisible();
    const banner = frame.getByRole("region", { name: "Lotte Brandsma" });
    await expect(banner).toContainText("Synthetic display data");
    await expect(banner).toContainText("Female");
    await expect(banner).toContainText("1961-04-17");
    await expect(banner).toContainText(EHR_1);
    await expect(frame.getByRole("region", { name: "Launch context" })).toContainText(
      "Maren Okafor",
    );

    const iframe = frame.getByTitle(APP_TITLE);
    await expect(iframe).toHaveAttribute("sandbox", "allow-scripts allow-same-origin allow-forms");
    await expect(iframe).toHaveAttribute("allow", "clipboard-write");
    const app = frame.frameLocator(`iframe[title="${APP_TITLE}"]`);
    await runAppInFrame(app);
    await expect(await contextValue(app, "ehrId")).toHaveText(EHR_1);
    await expect(await contextValue(app, "need_patient_banner")).toHaveText("false");
    await expectNoAxeViolations(frame);

    // WCAG 2.2 SC 1.4.10: the frame page reflows at 320 CSS px.
    await frame.setViewportSize({ width: 320, height: 800 });
    expect(await frame.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  });

  test("without the banner, the app is told to show its own (need_patient_banner true)", async ({
    page,
  }) => {
    const frame = await launchIntoFrame(page, "?simulateEhrFrame=true&showFrameBanner=false");
    await expect(frame.getByRole("region", { name: "Lotte Brandsma" })).toHaveCount(0);
    await expect(frame.getByRole("region", { name: "Launch context" })).toContainText(
      "The launch options hide the frame's banner.",
    );
    const app = frame.frameLocator(`iframe[title="${APP_TITLE}"]`);
    await runAppInFrame(app);
    await expect(await contextValue(app, "need_patient_banner")).toHaveText("true");
    await expectNoAxeViolations(frame);
  });

  test("says in plain words when the EHR has no demo display data and no practitioner is set (#195)", async ({
    page,
  }) => {
    const frame = await launchIntoFrame(
      page,
      `?simulateEhrFrame=true&ehrIds=${STUB_EHR.discovered}`,
    );
    await expect(frame.getByRole("region", { name: "Patient", exact: true })).toContainText(
      "No demo display data for this EHR, so the banner shows its ehr_id only.",
    );
    await expect(frame.getByRole("region", { name: "Launch context" })).toContainText(
      "Any practitioner, chosen at sign-in",
    );
    await expect(frame.getByText(/fixture/i)).toHaveCount(0);
    await expectNoAxeViolations(frame);
  });

  test("marks a deceased patient with text and an icon, and reflows a long name at 320 px", async ({
    page,
  }) => {
    const frame = await launchIntoFrame(
      page,
      "?simulateEhrFrame=true&ehrIds=82f031e7-089e-4d12-aecc-24eec0bd66b9",
    );
    const banner = frame.getByRole("region", { name: /^Łukasz Wilhelmus/ });
    await expect(banner).toContainText("Deceased");
    await expect(banner).toContainText("Age at death");
    await expect(banner).toContainText("2009-03-15");
    await expectNoAxeViolations(frame);
    // WCAG 2.2 SC 1.4.10: the long synthetic name wraps inside the banner.
    await frame.setViewportSize({ width: 320, height: 800 });
    expect(await frame.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
  });

  test("the keyboard reaches the controls around the app without entering it", async ({ page }) => {
    const frame = await launchIntoFrame(page, "?simulateEhrFrame=true");
    const newTab = frame.getByRole("link", { name: "Open the app in a new tab" });
    await expect(newTab).toHaveAttribute("target", "_blank");
    await expect(newTab).toHaveAttribute("rel", "noopener noreferrer");
    const href = await newTab.getAttribute("href");
    expect(new URL(href ?? "").pathname).toBe("/sample-app/launch");

    const skip = frame.getByRole("link", { name: "Skip past the app frame" });
    await skip.focus();
    await frame.keyboard.press("Enter");
    await expect(frame.getByText(/^End of the app frame\./)).toBeFocused();
  });

  test("frames only the app's origin and refuses to be framed itself (CSP Level 3)", async ({
    request,
    baseURL,
  }) => {
    const app = `https://app.example.test/launch?iss=${encodeURIComponent(baseURL ?? "")}&launch=x`;
    const response = await request.get(`/ehr?app=${encodeURIComponent(app)}`);
    expect(response.headers()["content-security-policy"]).toBe(
      "frame-src 'self' https://app.example.test; frame-ancestors 'none'",
    );
    const none = await request.get("/ehr?app=javascript%3Aalert(1)");
    expect(none.headers()["content-security-policy"]).toBe(
      "frame-src 'none'; frame-ancestors 'none'",
    );
  });

  test("refuses an app URL that is not a launch of this launcher, and says what to do", async ({
    page,
  }) => {
    await page.goto(`/ehr?app=${encodeURIComponent("javascript:alert(1)")}`);
    await expect(page).toHaveTitle(/^Simulated EHR · /);
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("The EHR frame cannot load this app");
    await expect(alert).toContainText("must be an absolute https URL");
    await expect(page.locator("iframe")).toHaveCount(0);
    await expectNoAxeViolations(page);

    await page.goto("/ehr");
    await expect(page.getByRole("alert")).toContainText("This page needs an app to load.");
    await expectNoAxeViolations(page);
  });
});
