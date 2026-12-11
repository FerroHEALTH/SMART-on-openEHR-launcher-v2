// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test, waitForHydration } from "../e2e-support/hydration";
import { EHR_1 } from "../fixtures/launch-options";
import { STUB_EHR } from "../fixtures/stub-cdr";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function expectNoPageScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
}

/** Signs in as the first practitioner and allows the request on the simulated screens. */
async function signInAndAllow(page: Page) {
  await expect(page).toHaveTitle(/^Sign in \(simulated\)/);
  await page.getByRole("radio", { name: /Maren Okafor/ }).check();
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveTitle(/^Consent \(simulated\)/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Allow client sample-app to use your data?",
  );
  await page.getByRole("button", { name: "Allow" }).click();
}

/** Runs the ad-hoc AQL query of the sample app and waits for its announced answer. */
async function runAdhocQuery(page: Page) {
  await page.getByRole("button", { name: "Run the AQL query" }).click();
  const calls = page.getByRole("region", { name: "Calls through the proxy" });
  await expect(calls.getByRole("status").filter({ hasText: /^Ad-hoc AQL query: / })).toHaveText(
    /^Ad-hoc AQL query: answered status 200 with \d+ rows?\.$/,
  );
}

test.describe("the bundled sample app (SMART App Launch 2.2; SMART on openEHR)", () => {
  test("an embedded launch from the launch form ends in an AQL result through the proxy", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    // The empty form launches the sample app with the first fixture EHR (#28).
    await expect(page.getByRole("region", { name: "Launch" }).getByRole("status")).toContainText(
      "Practitioner EHR launch, open client.",
    );
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;

    await signInAndAllow(app);
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);
    await expect(app).toHaveTitle(/^Sample app · /);
    await expect(app.getByRole("heading", { level: 1, name: "Sample app" })).toBeVisible();
    const launchContext = app.getByRole("region", { name: "Launch context" });
    await expect(launchContext.getByRole("definition").filter({ hasText: EHR_1 })).toBeVisible();
    await expect(
      app.getByRole("region", { name: "Access token", exact: true }).getByRole("status"),
    ).toContainText("Valid: the signature matches the issuer's key set");
    await expect(app.getByRole("region", { name: "Access token claims" })).toContainText(
      `"ehrId": "${EHR_1}"`,
    );
    await expect(app.getByRole("region", { name: "ID token claims" })).toContainText(
      '"aud": "sample-app"',
    );

    await runAdhocQuery(app);
    await expect(app.getByRole("table")).toContainText(STUB_EHR.active);

    await app.getByRole("textbox", { name: "Qualified query name" }).fill("org.example::vitals");
    await app.getByRole("button", { name: "Run the stored query" }).click();
    await expect(app.getByRole("status").filter({ hasText: /^Stored query: / })).toHaveText(
      "Stored query: answered status 200 with 1 row.",
    );

    await app.getByRole("button", { name: "Read the EHR" }).click();
    await expect(app.getByRole("status").filter({ hasText: /^EHR read: / })).toHaveText(
      "EHR read: answered status 200.",
    );
    await expectNoAxeViolations(app);

    // WCAG 2.2 SC 1.4.10: the tokens and results wrap or scroll in their own regions.
    await app.setViewportSize({ width: 320, height: 800 });
    await expectNoPageScroll(app);
  });

  test("a standalone launch through the EHR choice ends in an AQL result", async ({ page }) => {
    await page.goto("/?launchType=standalone");
    await page.getByRole("link", { name: "Launch the sample app" }).click();
    await signInAndAllow(page);
    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await page.getByRole("radio", { name: /^Select Lotte Brandsma/ }).check();
    await page.getByRole("button", { name: "Continue" }).click();

    await expect(page).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(page);
    await expect(
      page
        .getByRole("region", { name: "Launch context" })
        .getByRole("definition")
        .filter({ hasText: EHR_1 }),
    ).toBeVisible();
    await runAdhocQuery(page);
    await expectNoAxeViolations(page);
  });

  test("the issuer form names the problem and starts a standalone launch", async ({
    page,
    baseURL,
  }) => {
    await page.goto("/sample-app/launch");
    await expect(page).toHaveTitle(/^Launch: sample app · /);
    await expectNoAxeViolations(page);
    const issuer = page.getByRole("textbox", { name: "Issuer URL (iss)" });
    await issuer.fill("https://elsewhere.example.test");
    await page.getByRole("button", { name: "Launch" }).click();
    await expect(issuer).toHaveAccessibleDescription(
      /The sample app launches only against this launcher/,
    );
    await expect(issuer).toBeFocused();
    await expectNoAxeViolations(page);

    await issuer.fill(baseURL ?? "");
    await page.getByRole("button", { name: "Launch" }).click();
    await expect(page).toHaveTitle(/^Sign in \(simulated\)/);
  });

  test("shows the authorization server's error plainly (RFC 6749 §4.1.2.1)", async ({
    page,
    context,
  }) => {
    await page.goto("/?simulatedError=authorize-invalid-scope");
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;
    await expect(app).toHaveURL(/\/sample-app\/callback$/);
    const alert = app.getByRole("alert");
    await expect(alert).toContainText("The authorization server answered error invalid_scope");
    await expect(alert).toContainText("simulated by the launch options");
    await expect(app.getByRole("status")).toHaveText("The launch stopped.");
    await expectNoAxeViolations(app);
  });

  test("shows the proxy's refusal with its RFC 6750 challenge (RFC 6750 §3.1)", async ({
    page,
    context,
  }) => {
    // A patient signed in as the user runs no AQL through a user/ scope (proxy rule P6).
    await page.goto("/?userType=patient&skipLogin=true&skipConsent=true");
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);
    await app.getByRole("button", { name: "Run the AQL query" }).click();
    await expect(app.getByRole("status").filter({ hasText: /^Ad-hoc AQL query: / })).toHaveText(
      "Ad-hoc AQL query: refused with status 403, error insufficient_scope.",
    );
    const challenge = app.getByRole("heading", { name: /WWW-Authenticate challenge \(Bearer/ });
    await expect(challenge).toBeVisible();
    await expect(
      app.getByRole("definition").filter({ hasText: /^insufficient_scope$/ }),
    ).toBeVisible();
    await expectNoAxeViolations(app);
  });

  test("shows a simulated expired token as the proxy's 401 invalid_token (RFC 6750 §3.1)", async ({
    page,
    context,
  }) => {
    await page.goto(
      "/?userType=patient&skipLogin=true&skipConsent=true&simulatedError=request-expired-token",
    );
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await expect(app.getByRole("region", { name: "Access token claims" })).toContainText(
      '"sim_error": "request-expired-token"',
    );
    await app.getByRole("button", { name: "Read the EHR" }).click();
    await expect(app.getByRole("status").filter({ hasText: /^EHR read: / })).toHaveText(
      "EHR read: refused with status 401, error invalid_token.",
    );
    await expect(
      app.getByRole("heading", { name: /WWW-Authenticate challenge \(Bearer/ }),
    ).toBeVisible();
    await expect(
      app.getByRole("definition").filter({
        hasText:
          "the access token is expired: simulated by the launch options (simulatedError request-expired-token)",
      }),
    ).toBeVisible();
    await expectNoAxeViolations(app);
  });

  test("says when the tab holds no launch, and offers the ways to start one", async ({ page }) => {
    await page.goto("/sample-app/");
    await expect(page.getByText("No launch in this tab")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to the launcher" })).toBeVisible();
    await expectNoAxeViolations(page);
  });
});
