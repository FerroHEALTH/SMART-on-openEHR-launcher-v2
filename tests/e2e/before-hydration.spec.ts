// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, HYDRATED_ATTRIBUTE, test, waitForHydration } from "../e2e-support/hydration";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const SECRET = "sandbox-secret-Zq7wX2";
const REGISTERED_SECRET_CLIENT = "/?clientMode=registered&clientType=confidential-symmetric";

/** Holds every script of the launcher until the returned function releases them. */
async function holdScripts(page: Page): Promise<() => void> {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\.m?js(\?.*)?$/, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

test.describe("a launcher page before it is hydrated (#178)", () => {
  test("keeps Browse EHRs and Launch disabled until React owns the page, then enables them", async ({
    page,
  }) => {
    const release = await holdScripts(page);
    // With a launch URL, so the only reason Launch waits is the hydration (#183).
    await page.goto(
      `/?launchType=ehr&launchUrl=${encodeURIComponent("https://app.example.test/launch")}`,
      {
        waitUntil: "commit",
      },
    );
    const browse = page.getByRole("button", { name: "Browse EHRs" });
    const launch = page.getByRole("button", { name: "Launch", exact: true });
    const sampleApp = page.getByRole("button", { name: "Launch the sample app" });
    const status = page.getByRole("region", { name: "Launch" }).getByRole("status");
    await expect(browse).toBeDisabled();
    await expect(launch).toBeDisabled();
    await expect(sampleApp).toBeDisabled();
    await expect(status).toContainText("The launcher is loading");
    await expect(status).not.toContainText("Ready");
    await expect(page.locator("html")).toHaveAttribute(HYDRATED_ATTRIBUTE, "false");

    release();
    await waitForHydration(page);
    await expect(browse).toBeEnabled();
    await expect(launch).toBeEnabled();
    await expect(sampleApp).toBeEnabled();
    await expect(status).toContainText("Ready.");
    await browse.click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test("keeps the hydration marker out of what axe reports (WCAG 2.2 AA)", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute(HYDRATED_ATTRIBUTE, "true");
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });
});

test.describe("the launch form without JavaScript (#178)", () => {
  test.use({ javaScriptEnabled: false });

  test("says in a noscript notice that the launcher needs JavaScript, and keeps its buttons disabled", async ({
    page,
  }) => {
    // Chromium under Playwright still renders <noscript> as if scripts ran, so the test reads the
    // notice from the server's HTML.
    const html = await (await page.request.get("/")).text();
    expect(html).toMatch(
      /<noscript>.*The launcher needs JavaScript: its forms and pickers do not work without it\..*<\/noscript>/s,
    );
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Browse EHRs" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Launch", exact: true })).toBeDisabled();
  });

  test("never sends the client secret to the page URL when Enter submits the form natively", async ({
    page,
  }) => {
    await page.goto(REGISTERED_SECRET_CLIENT);
    const secret = page.getByRole("textbox", { name: "Client secret" });
    await secret.fill(SECRET);
    await secret.press("Enter");
    await page.waitForLoadState("load");
    expect(page.url()).not.toContain(SECRET);
    expect(page.url()).not.toContain("secret=");
  });
});
