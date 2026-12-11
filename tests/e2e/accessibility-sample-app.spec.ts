// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Page } from "@playwright/test";
import { SAMPLE_PAGES } from "../../src/lib/sample-app/pages";
import {
  expectNoAxeViolations,
  obscuredFocusStops,
  textSpacingProblems,
} from "../e2e-support/a11y";
import { chooseEpisode } from "../e2e-support/episode";
import { expect, test, waitForHydration } from "../e2e-support/hydration";
import { openSamplePage, sampleSection } from "../e2e-support/sample-app";

// The accessibility pass of the sample app (#29): every page, by axe, text spacing and focus.

/** Launches the sample app from the empty form and returns its tab, on the overview. */
async function launchSampleApp(page: Page): Promise<Page> {
  await page.goto("/");
  const opened = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Launch the sample app" }).click();
  const app = await opened;
  await app.getByRole("radio", { name: /Maren Okafor/ }).check();
  await app.getByRole("button", { name: "Sign in" }).click();
  await app.getByRole("button", { name: "Allow" }).click();
  await chooseEpisode(app);
  await expect(app).toHaveURL(/\/sample-app\/?$/);
  await waitForHydration(app);
  await expect(sampleSection(app, "Launch status")).toBeVisible();
  return app;
}

/** Runs `check` on every page of the sample app, and on the access token's JSON view. */
async function everyPage(app: Page, check: (name: string) => Promise<void>) {
  for (const { title } of SAMPLE_PAGES) {
    await openSamplePage(app, title);
    await check(title);
  }
  const token = await openSamplePage(app, "Access token");
  await token.getByRole("tab", { name: "JSON" }).first().click();
  await expect(token.getByRole("tab", { name: "JSON" }).first()).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await check("Access token, JSON view");
}

test.describe("the accessibility pass of the sample app (WCAG 2.2 A and AA)", () => {
  // Each journey launches once and walks all twelve views.
  test.describe.configure({ timeout: 120_000 });

  for (const { title } of SAMPLE_PAGES) {
    test(`the ${title} page passes the axe scan`, async ({ page }) => {
      const app = await launchSampleApp(page);
      await openSamplePage(app, title);
      await expectNoAxeViolations(app);
    });
  }

  test("the access token's JSON view passes the axe scan", async ({ page }) => {
    const app = await launchSampleApp(page);
    const token = await openSamplePage(app, "Access token");
    const json = token.getByRole("tab", { name: "JSON" }).first();
    await json.click();
    await expect(json).toHaveAttribute("aria-selected", "true");
    await expectNoAxeViolations(app);
  });

  for (const width of [390, 1440]) {
    test(`every page keeps all its text with the text spacing of SC 1.4.12 at ${width} px`, async ({
      page,
    }) => {
      const app = await launchSampleApp(page);
      await app.setViewportSize({ width, height: 900 });
      const problems: string[] = [];
      await everyPage(app, async (name) => {
        for (const problem of await textSpacingProblems(app)) problems.push(`${name}: ${problem}`);
      });
      expect(problems).toEqual([]);
    });

    test(`no focused control on any page sits under a sticky element at ${width} px (SC 2.4.11)`, async ({
      page,
    }) => {
      const app = await launchSampleApp(page);
      await app.setViewportSize({ width, height: 700 });
      const problems: string[] = [];
      await everyPage(app, async (name) => {
        for (const problem of await obscuredFocusStops(app)) problems.push(`${name}: ${problem}`);
      });
      expect(problems).toEqual([]);
    });
  }
});
