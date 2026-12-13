// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "../e2e-support/hydration";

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
    // U2: the badge and one sentence in the header, once on the page.
    const statement =
      "Synthetic data, tokens signed with sandbox keys; never use it with real patient data or against a production system.";
    await expect(page.getByRole("banner").getByText(statement, { exact: true })).toBeVisible();
    await expect(page.getByText(statement, { exact: true })).toHaveCount(1);
    await expect(page.getByRole("banner").getByText("Sandbox", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "GitHub", exact: true })).toHaveAttribute(
      "href",
      "https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2",
    );
  });

  test("serves the icon at /favicon.ico and /favicon.svg, with no console error (#128)", async ({
    page,
  }) => {
    const ico = await page.request.get("/favicon.ico");
    expect(ico.status()).toBe(200);
    expect(ico.headers()["content-type"]).toMatch(/^image\/(x-icon|vnd\.microsoft\.icon)/);
    const svg = await page.request.get("/favicon.svg");
    expect(svg.status()).toBe(200);
    expect(svg.headers()["content-type"]).toMatch(/^image\/svg\+xml/);

    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    expect(errors).toEqual([]);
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
