// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { EHR_1, EPISODE_1, testPublicJwks } from "../fixtures/launch-options";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const APP_LAUNCH_URL = "https://app.example.test/launch";

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

/** Presses Tab until `target` has focus, so a journey moves through the page as a keyboard user. */
async function tabTo(page: Page, target: Locator, limit = 60) {
  for (let i = 0; i < limit; i += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab never reached ${target.toString()}`);
}

test.describe("the launch form", () => {
  test("launches an EHR launch with the keyboard alone (WCAG 2.1.1)", async ({ page, context }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: "SMART on openEHR launcher" }),
    ).toBeVisible();
    await expect(page.getByRole("radio", { name: "EHR launch" })).toBeChecked();

    const launchUrl = page.getByRole("textbox", { name: "Your app's launch URL" });
    await tabTo(page, launchUrl);
    await page.keyboard.type(APP_LAUNCH_URL);
    const ehrId = page.getByRole("textbox", { name: "EHR id" });
    await tabTo(page, ehrId);
    await page.keyboard.type(EHR_1);
    const episode = page.getByRole("textbox", { name: "Episode id" });
    await tabTo(page, episode);
    await page.keyboard.type(EPISODE_1);

    const launch = page.getByRole("link", { name: "Launch the app (opens in a new tab)" });
    await expect(launch).toBeVisible();
    await expect(page.getByText("launch context: ehrId")).toBeVisible();
    await expect(page.getByRole("definition").filter({ hasText: EPISODE_1 })).toBeVisible();

    // The app is not served in this test, so its page is answered here.
    await context.route(`${APP_LAUNCH_URL}?**`, (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>App</title>" }),
    );
    // A shift-tab round trip keeps the order logical in both directions (WCAG 2.4.3).
    await tabTo(page, launch);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(launch).toBeFocused();
    const opened = context.waitForEvent("page");
    await page.keyboard.press("Enter");
    const app = await opened;
    await app.waitForLoadState();
    const url = new URL(app.url());
    expect(url.origin + url.pathname).toBe(APP_LAUNCH_URL);
    expect(url.searchParams.get("iss")).toBe(new URL(page.url()).origin);
    const value = url.searchParams.get("launch") ?? "";
    // SMART on openEHR, "Launch Parameter as a Token": base64url JSON with the context.
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    expect(decoded).toMatchObject({ ehrId: EHR_1, episodeId: EPISODE_1 });
    expect(typeof decoded.__launch).toBe("string");

    await expectNoAxeViolations(page);
  });

  test("keeps the options in the URL, so a reload restores them (WCAG 3.3.7)", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("textbox", { name: "Your app's launch URL" }).fill(APP_LAUNCH_URL);
    await page.getByRole("textbox", { name: "EHR id" }).fill(EHR_1);
    await page.getByRole("checkbox", { name: "Skip the consent screen" }).check();
    await expect(page).toHaveURL(/skipConsent=true/);
    await expect(page).toHaveURL(new RegExp(`ehrIds=${EHR_1}`));
    await expect(page).not.toHaveURL(/clientMode=/);

    await page.reload();
    await expect(page.getByRole("textbox", { name: "EHR id" })).toHaveValue(EHR_1);
    await expect(page.getByRole("checkbox", { name: "Skip the consent screen" })).toBeChecked();
    await expect(page.getByRole("link", { name: /Launch the app/ })).toBeVisible();
  });

  test("shows each problem next to its field after a check and focuses the first", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("status").filter({ hasText: "2 problems" })).toBeVisible();
    // Nothing is shown before the first check.
    await expect(page.getByText("Enter the app's launch URL to launch it")).toHaveCount(0);

    await page.getByRole("button", { name: "Check the launch options" }).click();
    const launchUrl = page.getByRole("textbox", { name: "Your app's launch URL" });
    await expect(launchUrl).toBeFocused();
    await expect(launchUrl).toHaveAttribute("aria-invalid", "true");
    await expect(launchUrl).toHaveAccessibleDescription(/Enter the app's launch URL to launch it/);
    await expect(page.getByRole("textbox", { name: "EHR id" })).toHaveAccessibleDescription(
      /An EHR launch opens with one EHR: enter exactly one EHR id/,
    );
    await expectNoAxeViolations(page);

    await launchUrl.fill("javascript:alert(1)");
    await expect(launchUrl).toHaveAccessibleDescription(
      /must be an absolute https URL, or http on localhost/,
    );
    await expect(page.getByRole("link", { name: /Launch the app/ })).toHaveCount(0);
  });

  test("names the scope token the grammar refuses", async ({ page }) => {
    await page.goto("/?launchType=standalone&clientMode=registered&clientId=my-app");
    await page.getByRole("textbox", { name: "Redirect URIs" }).fill("https://app.example.test/cb");
    await page
      .getByRole("textbox", { name: "Allowed scopes" })
      .fill("launch patient/composition-*.rx");
    await page.getByRole("button", { name: "Check the launch options" }).click();
    const scope = page.getByRole("textbox", { name: "Allowed scopes" });
    await expect(scope).toBeFocused();
    await expect(scope).toHaveAccessibleDescription(/patient\/composition-\*\.rx/);
    await expectNoAxeViolations(page);
  });

  test("gives a standalone launch an issuer to copy, with a discovery document", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await page.getByRole("radio", { name: "Standalone launch" }).check();
    await expect(page.getByRole("textbox", { name: "Your app's launch URL" })).toHaveCount(0);
    await page
      .getByRole("combobox", { name: "Simulated error" })
      .selectOption("authorize-invalid-scope");

    const output = page.getByRole("region", { name: "Your launch" });
    await expect(output.getByRole("note")).toContainText("A simulated error is active");
    await expect(output.getByRole("note")).toContainText("Authorize: invalid_scope");
    const iss = output.getByRole("definition").first();
    await expect(iss).toContainText("/sim/");
    const issuer = (await iss.textContent()) ?? "";

    await output.getByRole("button", { name: "Copy the issuer URL" }).click();
    const toast = page.getByRole("listitem").filter({ hasText: "Copied the issuer URL" });
    await expect(toast).toBeVisible();
    // The scan reads the toast once its entry animation has finished.
    await expect(toast).toHaveCSS("opacity", "1");
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(issuer);

    const discovery = await page.request.get(`${issuer}/.well-known/smart-configuration`);
    expect(discovery.status()).toBe(200);
    await expectNoAxeViolations(page);
  });

  test("opens a shared backend-service link with its issuer", async ({ page }) => {
    const search = new URLSearchParams({
      launchType: "backend-service",
      clientId: "my-service",
      scope: "system/composition-*.rs",
      jwksUrl: "https://service.example.test/jwks",
    });
    await page.goto(`/?${search.toString()}`);
    await expect(page.getByRole("heading", { level: 2, name: "Context and sign-in" })).toHaveCount(
      0,
    );
    const output = page.getByRole("region", { name: "Your launch" });
    await expect(output.getByText("my-service")).toBeVisible();
    await expect(output.getByRole("button", { name: "Copy the issuer URL" })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("shows the size budget refusal on the JWKS field, with the JWKS URL advice", async ({
    page,
  }) => {
    const keys = Array.from({ length: 4 }, () => testPublicJwks(4096).keys).flat();
    const search = new URLSearchParams({
      launchType: "backend-service",
      clientId: "my-service",
      scope: "system/composition-*.rs",
      jwks: JSON.stringify({ keys }),
    });
    await page.goto(`/?${search.toString()}`);
    const jwks = page.getByRole("textbox", { name: "JWKS", exact: true });
    await expect(jwks).toHaveAttribute("aria-invalid", "true");
    await expect(jwks).toHaveAccessibleDescription(
      /over the limit of 3072; register a JWKS URL in place of an inline JWKS/,
    );
    await expect(
      page
        .getByRole("region", { name: "Your launch" })
        .getByText("The launcher cannot encode these options"),
    ).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("reflows at 320 CSS px without horizontal scrolling (WCAG 1.4.10)", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`/?launchUrl=${encodeURIComponent(APP_LAUNCH_URL)}&ehrIds=${EHR_1}`);
    await expect(page.getByRole("link", { name: /Launch the app/ })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await expectNoAxeViolations(page);
  });
});
