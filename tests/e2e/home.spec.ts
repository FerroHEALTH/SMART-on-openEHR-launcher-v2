// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

test.describe("the home page", () => {
  test("renders on the server with its title, heading and sandbox notice", async ({ page }) => {
    const response = await page.request.get("/");
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain("<title>SMART on openEHR launcher</title>");
    expect(html).toContain('lang="en"');
    expect(html).toContain("synthetic demo data");

    await page.goto("/");
    await expect(page).toHaveTitle("SMART on openEHR launcher");
    await expect(
      page.getByRole("heading", { level: 1, name: "SMART on openEHR launcher" }),
    ).toBeVisible();
    const notice = page.getByRole("banner").getByText(/This is a test sandbox/);
    await expect(notice).toContainText("every record is synthetic demo data");
    await expect(notice).toContainText("Tokens are signed with sandbox keys");
    await expect(notice).toContainText("never use it with real patient data");
    await expect(page.getByRole("banner").getByText("Sandbox: synthetic data")).toBeVisible();
    await expect(page.getByRole("link", { name: "GitHub", exact: true })).toHaveAttribute(
      "href",
      "https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2",
    );
  });

  test("offers a skip link to the main content as the first stop (WCAG 2.4.1)", async ({
    page,
  }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#main$/);
  });

  test("has no WCAG 2.2 A or AA violations", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("main")).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });

  test("answers an unknown address with a 404 page", async ({ page }) => {
    const response = await page.goto("/no-such-page");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });
});
