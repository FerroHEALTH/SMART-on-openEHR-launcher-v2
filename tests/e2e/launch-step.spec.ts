// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../e2e-support/hydration";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const APP_LAUNCH_URL = "https://app.example.test/launch";
const MISSING_URL = "Launch needs your app’s launch URL.";
const WIDTHS = [320, 390, 768, 1440] as const;

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

function bar(page: Page) {
  return page.getByRole("region", { name: "Launch" });
}

function launchButton(page: Page) {
  return bar(page).getByRole("button", { name: "Launch", exact: true });
}

function sampleAppButton(page: Page) {
  return bar(page).getByRole("button", { name: "Launch the sample app" });
}

function launchUrlField(page: Page) {
  return page.getByRole("textbox", { name: "Your app's launch URL" });
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error(`${locator.toString()} is not laid out`);
  return found;
}

test.describe("the launch step", () => {
  test("with no launch URL, Launch is unavailable and says why; the sample app still launches", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    await expect(bar(page).getByRole("status")).toContainText(MISSING_URL);
    const launch = launchButton(page);
    await expect(launch).toHaveAttribute("aria-disabled", "true");
    await expect(launch).toHaveAccessibleDescription(new RegExp(`^${MISSING_URL}`));
    await expect(sampleAppButton(page)).not.toHaveAttribute("aria-disabled");
    await expectNoAxeViolations(page);

    // By keyboard: Launch stays in the tab order, and Enter on it moves to the field to fill.
    let opened = false;
    context.on("page", () => {
      opened = true;
    });
    await launch.focus();
    await page.keyboard.press("Enter");
    await expect(launchUrlField(page)).toBeFocused();
    // Enter in the empty field submits the form implicitly, which Launch refuses as well.
    await page.keyboard.press("Enter");
    await expect(launchUrlField(page)).toBeFocused();
    expect(opened).toBe(false);

    const app = context.waitForEvent("page");
    await sampleAppButton(page).click();
    await expect(await app).toHaveTitle(/^Sign in \(simulated\)/);
  });

  test("with an invalid launch URL, Launch refuses, names the problem and shows the field's error", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    await launchUrlField(page).fill("ftp://app.example.test");
    await expect(bar(page).getByRole("status")).toContainText("1 problem: Launch URL.");
    await expect(launchButton(page)).toHaveAccessibleDescription(/^1 problem: Launch URL/);
    let opened = false;
    context.on("page", () => {
      opened = true;
    });
    await launchButton(page).click();
    expect(opened).toBe(false);
    await expect(launchUrlField(page)).toBeFocused();
    await expect(launchUrlField(page)).toHaveAccessibleDescription(
      /must be an absolute https URL, or http on localhost/,
    );
    await expectNoAxeViolations(page);
  });

  test("with a valid launch URL, Launch is available and the status says Ready", async ({
    page,
  }) => {
    await page.goto(`/?launchUrl=${encodeURIComponent(APP_LAUNCH_URL)}`);
    await expect(bar(page).getByRole("status")).toContainText(
      "Ready. Practitioner EHR launch, open client.",
    );
    await expect(launchButton(page)).not.toHaveAttribute("aria-disabled");
    await expect(launchButton(page)).toHaveAccessibleDescription(/^Ready\./);
    await expectNoAxeViolations(page);
  });

  test("with a form error, both buttons refuse and the status names the field", async ({
    page,
    context,
  }) => {
    await page.goto(`/?launchUrl=${encodeURIComponent(APP_LAUNCH_URL)}`);
    await page.getByRole("button", { name: "Remove Lotte Brandsma" }).click();
    await expect(bar(page).getByRole("status")).toContainText("1 problem: EHR.");
    let opened = false;
    context.on("page", () => {
      opened = true;
    });
    await sampleAppButton(page).click();
    await expect(page.getByRole("button", { name: "Browse EHRs" })).toBeFocused();
    await launchButton(page).click();
    await expect(page.getByRole("button", { name: "Browse EHRs" })).toBeFocused();
    expect(opened).toBe(false);
    await expectNoAxeViolations(page);
  });

  for (const width of WIDTHS) {
    test(`lays out the launch step after the options, in the page flow, at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      // The launch URL is asked in step 1, with its help under it.
      const yourApp = page.getByRole("region", { name: "1 Your app" });
      const input = await box(yourApp.getByRole("textbox", { name: "Your app's launch URL" }));
      const help = await box(yourApp.getByText(/^An https URL, or http on a loopback host/));
      expect(help.y).toBeGreaterThanOrEqual(input.y + input.height);
      const launch = await box(launchButton(page));
      const sample = await box(sampleAppButton(page));
      expect(launch.y).toBeGreaterThan(input.y);
      // Launch and the sample app share a row, or stack at full width on a narrow screen.
      if (width >= 640) {
        expect(Math.abs(sample.y - launch.y)).toBeLessThanOrEqual(1);
        expect(sample.x).toBeGreaterThan(launch.x);
      } else {
        expect(Math.abs(sample.x - launch.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(sample.width - launch.width)).toBeLessThanOrEqual(1);
      }
      // The step scrolls with the page and never floats over it (owner decision).
      await expect(bar(page)).toHaveCSS("position", "static");
      const status = await box(bar(page).getByRole("status"));
      const details = await box(bar(page).getByRole("button", { name: "Details" }));
      const region = await box(bar(page));
      // The status row stays inside the bar (WCAG 1.4.10).
      expect(status.x).toBeGreaterThanOrEqual(region.x);
      expect(details.x + details.width).toBeLessThanOrEqual(region.x + region.width);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
    });
  }
});
