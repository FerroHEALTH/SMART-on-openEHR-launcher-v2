// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../e2e-support/hydration";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const WIDTHS = [320, 390, 768, 1024, 1280, 1440, 1920, 2560] as const;
/** The widest the launcher's content grows (#185): 100rem. */
const MAX_CONTENT = 1600;

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function expectNoPageScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error(`${locator.toString()} is not laid out`);
  return found;
}

/** Returns the left and right edges of an element's content box, inside its padding. */
async function contentEdges(locator: Locator) {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      left: rect.left + Number.parseFloat(style.paddingLeft),
      right: rect.right - Number.parseFloat(style.paddingRight),
    };
  });
}

/** Collects the console errors and uncaught exceptions a page load logs. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

test.describe("the launcher pages on every screen width (#185)", () => {
  for (const width of WIDTHS) {
    test(`the launch page and a registered client lay out at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const heading = await box(page.getByRole("heading", { level: 1 }));
      const footer = page.getByRole("contentinfo");
      const edges = await contentEdges(footer);
      // The footer spans the content width of the page above it.
      expect(Math.abs(edges.left - heading.x)).toBeLessThanOrEqual(1);
      const bar = await box(page.getByRole("region", { name: "Launch" }));
      expect(Math.abs(edges.right - (bar.x + bar.width))).toBeLessThanOrEqual(1);
      expect(edges.right - edges.left).toBeLessThanOrEqual(MAX_CONTENT);
      if (width >= 1920) expect(edges.right - edges.left).toBeGreaterThan(MAX_CONTENT - 1);

      const launchType = await box(page.getByRole("combobox", { name: "Launch type" }));
      const launchUrl = await box(page.getByRole("textbox", { name: "Your app's launch URL" }));
      const practitioners = await box(page.getByRole("combobox", { name: "Practitioners" }));
      const simulatedError = await box(page.getByRole("combobox", { name: "Simulated error" }));
      if (width >= 768) {
        // Two columns from md, the same two in every step.
        expect(launchType.x).toBeLessThan(launchUrl.x);
        expect(Math.abs(practitioners.x - launchUrl.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(simulatedError.x - launchUrl.x)).toBeLessThanOrEqual(1);
      } else {
        // One column below md.
        for (const field of [launchUrl, practitioners, simulatedError]) {
          expect(Math.abs(field.x - launchType.x)).toBeLessThanOrEqual(1);
        }
      }
      await expectNoPageScroll(page);
      await expectNoAxeViolations(page);

      await page.getByRole("radio", { name: "Registered client" }).click();
      await expect(page.getByRole("textbox", { name: "Client id" })).toBeVisible();
      await expectNoPageScroll(page);
      await expectNoAxeViolations(page);
    });
  }

  test("the footer sits at the bottom of the viewport on a short page", async ({ page }) => {
    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.goto("/no-such-page");
    const footer = await box(page.getByRole("contentinfo"));
    expect(Math.abs(footer.y + footer.height - 1440)).toBeLessThanOrEqual(1);
  });

  test("the EHR browser grows with the screen", async ({ page }) => {
    await page.setViewportSize({ width: 2560, height: 1440 });
    await page.goto("/");
    await page.getByRole("button", { name: "Browse EHRs" }).click();
    const dialog = await box(page.getByRole("dialog"));
    expect(dialog.width).toBeGreaterThan(1200);
    await expect(page.getByRole("dialog")).toHaveCSS("opacity", "1");
    await expectNoAxeViolations(page);
  });
});

test.describe("a page load logs no console error, a hydration warning included (#183)", () => {
  for (const path of [
    "/",
    "/?clientMode=registered",
    `/?launchUrl=${encodeURIComponent("https://app.example.test/launch")}`,
    "/?launchType=standalone",
    "/?launchType=backend-service",
    "/sample-app/",
    "/sample-app/launch",
    "/ehr",
  ]) {
    test(`loads ${path} cleanly`, async ({ page }) => {
      const errors = collectErrors(page);
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      expect(errors).toEqual([]);
    });
  }

  test("loads the simulated sign-in and consent cleanly", async ({ page, context }) => {
    await page.goto("/");
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;
    const errors = collectErrors(app);
    await expect(app).toHaveTitle(/^Sign in \(simulated\)/);
    await app.getByRole("radio").first().check();
    await app.getByRole("button", { name: "Sign in" }).click();
    await expect(app).toHaveTitle(/^Consent \(simulated\)/);
    await app.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
  });
});
