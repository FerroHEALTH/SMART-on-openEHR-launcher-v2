// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { FrameLocator, Page } from "@playwright/test";
import { chooseEpisode } from "../e2e-support/episode";
import { expect, test, waitForHydration } from "../e2e-support/hydration";
import { openSamplePage } from "../e2e-support/sample-app";
import { EHR_ACTIVE, EHR_NOT_QUERYABLE } from "../integration-support/demo";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const APP_TITLE = "App: Sample app";

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

/** Runs the sample app's ad-hoc AQL query and waits for its announced answer. */
async function runAdhocQuery(app: Page | FrameLocator) {
  await app.getByRole("button", { name: "Run the AQL query" }).click();
  const calls = app.getByRole("region", { name: "Try the API" });
  await expect(calls.getByRole("status").filter({ hasText: /^Ad-hoc AQL query: / })).toHaveText(
    /^Ad-hoc AQL query: answered status 200 with \d+ rows?\.$/,
  );
}

test.describe("the bundled sample app against the seeded CDR (SMART App Launch 2.2)", () => {
  test("an embedded launch in the simulated EHR frame reads the EHR in context from the CDR", async ({
    page,
  }) => {
    await page.goto("/?simulateEhrFrame=true&practitionerIds=practitioner-01");
    await expect(page.getByRole("region", { name: "Launch" }).getByRole("status")).toContainText(
      "Launch needs your app’s launch URL. Practitioner EHR launch, open client.",
    );
    await expectNoAxeViolations(page);
    const opened = page.context().waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const frame = await opened;
    await expect(frame).toHaveTitle(/^Simulated EHR · /);
    await waitForHydration(frame);
    await expect(frame.getByRole("region", { name: "Lotte Brandsma" })).toContainText(EHR_ACTIVE);

    const app = frame.frameLocator(`iframe[title="${APP_TITLE}"]`);
    await app.getByRole("radio", { name: /Maren Okafor/ }).check();
    await app.getByRole("button", { name: "Sign in" }).click();
    await app.getByRole("button", { name: "Allow" }).click();
    await chooseEpisode(app);
    await expect(app.getByRole("heading", { level: 1, name: "Sample app" })).toBeVisible();
    await waitForHydration(app);
    await openSamplePage(app, "Try the API");
    await runAdhocQuery(app);
    // The default query reads the EHR in context, which the CDR answers with that EHR alone.
    await expect(app.getByRole("table")).toContainText(EHR_ACTIVE);
    await app.getByRole("button", { name: "Read the EHR" }).click();
    await expect(app.getByRole("status").filter({ hasText: /^EHR read: / })).toHaveText(
      "EHR read: answered status 200.",
    );
    await expectNoAxeViolations(frame);
  });

  test("a standalone launch through the EHR choice runs a population query the CDR answers without the EHR that is not queryable", async ({
    page,
  }) => {
    await page.goto("/?launchType=standalone");
    await expectNoAxeViolations(page);
    await page.getByRole("link", { name: "Launch the sample app" }).click();
    await expect(page).toHaveTitle(/^Sign in \(simulated\)/);
    await expectNoAxeViolations(page);
    await page.getByRole("radio", { name: /Maren Okafor/ }).check();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await expectNoAxeViolations(page);
    await page.getByRole("radio", { name: /^Select Lotte Brandsma/ }).check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page).toHaveTitle(/^Choose an episode \(simulated\)/);
    await expectNoAxeViolations(page);
    await chooseEpisode(page);

    await expect(page).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(page);
    await openSamplePage(page, "Try the API");
    await page.getByRole("textbox", { name: /AQL query/ }).fill("SELECT e/ehr_id/value FROM EHR e");
    await runAdhocQuery(page);
    const table = page.getByRole("table");
    await expect(table).toContainText(EHR_ACTIVE);
    await expect(table).not.toContainText(EHR_NOT_QUERYABLE);
    await expectNoAxeViolations(page);
  });
});
