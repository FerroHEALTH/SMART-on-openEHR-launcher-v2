// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { chooseEpisode } from "../e2e-support/episode";
import { expect, test, waitForHydration } from "../e2e-support/hydration";
import { openSamplePage, SAMPLE_MENU, sampleSection } from "../e2e-support/sample-app";
import { EHR_1, EPISODE_1 } from "../fixtures/launch-options";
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

/** Opens a page of the sample app and switches it to its JSON view. */
async function showJson(page: Page, name: string) {
  const section = await openSamplePage(page, name);
  await section.getByRole("tab", { name: "JSON" }).first().click();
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
  const calls = await openSamplePage(page, "Try the API");
  await calls.getByRole("button", { name: "Run the AQL query" }).click();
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
    await chooseEpisode(app);
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);
    await expect(app).toHaveTitle(/^Sample app · /);
    await expect(app.getByRole("heading", { level: 1, name: "Sample app" })).toBeVisible();
    // The strip names the launch and its EHR on every page.
    const launch = sampleSection(app, "Launch status");
    await expect(launch.getByRole("definition").filter({ hasText: EHR_1 })).toBeVisible();
    await expect(
      launch.getByRole("definition").filter({ hasText: "EHR launch finished" }),
    ).toBeVisible();
    // The overview is the first page: the scopes and one line per check.
    const overview = sampleSection(app, "Overview");
    await expect(
      overview.getByRole("listitem").filter({ hasText: /^user\/aql-\*\.rs$/ }),
    ).toBeVisible();
    await expect(overview.getByRole("link", { name: /^Access token/ })).toContainText(
      /Valid: the signature matches the issuer's key set, and it expires in (59 minutes|60 minutes|1 hour)\./,
    );
    const accessToken = await openSamplePage(app, "Access token");
    await expect(accessToken.getByRole("status")).toContainText(
      "Valid: the signature matches the issuer's key set",
    );
    await showJson(app, "Access token");
    await expect(app.getByRole("region", { name: "Access token claims" })).toContainText(
      `"ehrId": "${EHR_1}"`,
    );
    // RFC 7515 §7.1: the token as received, its three parts named in text.
    await expect(app.getByRole("region", { name: "Access token as received" })).toContainText(
      /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/,
    );
    await expect(accessToken).toContainText("1. Header");
    await expect(accessToken).toContainText("3. Signature");
    await expectNoAxeViolations(app);
    await showJson(app, "ID token");
    await expect(app.getByRole("region", { name: "ID token claims" })).toContainText(
      '"aud": "sample-app"',
    );
    await expectNoAxeViolations(app);
    await runAdhocQuery(app);
    const calls = sampleSection(app, "Try the API");
    await expect(calls.getByRole("table")).toContainText(STUB_EHR.active);
    await expect(calls.getByRole("region", { name: "Ad-hoc AQL query: AQL sent" })).toContainText(
      "SELECT e/ehr_id/value",
    );

    await calls.getByRole("textbox", { name: "Qualified query name" }).fill("org.example::vitals");
    await calls.getByRole("button", { name: "Run the stored query" }).click();
    await expect(calls.getByRole("status").filter({ hasText: /^Stored query: / })).toHaveText(
      "Stored query: answered status 200 with 1 row.",
    );

    await calls.getByRole("button", { name: "Read the EHR" }).click();
    await expect(calls.getByRole("status").filter({ hasText: /^EHR read: / })).toHaveText(
      "EHR read: answered status 200.",
    );
    // On a wide screen the token's scopes sit beside the answers.
    await app.setViewportSize({ width: 1440, height: 900 });
    await expect(
      calls
        .getByRole("complementary", { name: "The token these calls send" })
        .getByRole("listitem")
        .filter({ hasText: /^user\/aql-\*\.rs$/ }),
    ).toBeVisible();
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
    await expect(page).toHaveTitle(/^Choose an episode \(simulated\)/);
    await chooseEpisode(page);

    await expect(page).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(page);
    const launch = sampleSection(page, "Launch status");
    await expect(launch.getByRole("definition").filter({ hasText: EHR_1 })).toBeVisible();
    await expect(
      sampleSection(page, "Overview")
        .getByRole("definition")
        .filter({ hasText: "Standalone launch" }),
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
    await page.goto("/?userType=patient&skipLogin=true&skipConsent=true&episodeMode=none");
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);
    const calls = await openSamplePage(app, "Try the API");
    await expect(calls).toContainText("forwards the call to the CDR configured for this launcher.");
    await calls.getByRole("button", { name: "Run the AQL query" }).click();
    await expect(calls.getByRole("status").filter({ hasText: /^Ad-hoc AQL query: / })).toHaveText(
      "Ad-hoc AQL query: refused with status 403, error insufficient_scope.",
    );
    const challenge = calls.getByRole("heading", { name: /WWW-Authenticate challenge \(Bearer/ });
    await expect(challenge).toBeVisible();
    await expect(
      calls.getByRole("definition").filter({ hasText: /^insufficient_scope$/ }),
    ).toBeVisible();
    await expectNoAxeViolations(app);
  });

  test("shows a simulated expired token as the proxy's 401 invalid_token (RFC 6750 §3.1)", async ({
    page,
    context,
  }) => {
    await page.goto(
      "/?userType=patient&skipLogin=true&skipConsent=true&episodeMode=none&simulatedError=request-expired-token",
    );
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);
    // Each read the app makes as it opens shows its own refusal on the overview.
    await expect(sampleSection(app, "Overview").getByRole("link", { name: /^CDR/ })).toContainText(
      "Refused with status 401, error invalid_token.",
    );
    await showJson(app, "Access token");
    await expect(app.getByRole("region", { name: "Access token claims" })).toContainText(
      '"sim_error": "request-expired-token"',
    );
    const server = await openSamplePage(app, "CDR");
    await expect(server.getByRole("status").filter({ hasText: /^Server options: / })).toHaveText(
      "Server options: refused with status 401, error invalid_token.",
    );
    await expect(
      server.getByRole("heading", { name: /WWW-Authenticate challenge \(Bearer/ }),
    ).toBeVisible();
    const ehr = await openSamplePage(app, "EHR");
    await expect(ehr.getByRole("status").filter({ hasText: /^EHR: / })).toHaveText(
      "EHR: refused with status 401, error invalid_token.",
    );
    const calls = await openSamplePage(app, "Try the API");
    await calls.getByRole("button", { name: "Read the EHR" }).click();
    await expect(calls.getByRole("status").filter({ hasText: /^EHR read: / })).toHaveText(
      "EHR read: refused with status 401, error invalid_token.",
    );
    await expect(
      calls.getByRole("heading", { name: /WWW-Authenticate challenge \(Bearer/ }),
    ).toBeVisible();
    await expect(
      calls.getByRole("definition").filter({
        hasText:
          "the access token is expired: simulated by the launch options (simulatedError request-expired-token)",
      }),
    ).toBeVisible();
    await expectNoAxeViolations(app);
  });

  test("shows the server, configuration, every token, the user, the EHR and the episode, and refreshes", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;
    await signInAndAllow(app);
    await chooseEpisode(app);
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);

    // ITS-REST 1.1.0, System API: the CDR's options through the proxy.
    const server = await openSamplePage(app, "CDR");
    await expect(server.getByRole("status").filter({ hasText: /^Server options: / })).toHaveText(
      "Server options: answered status 200.",
    );
    await expect(server.getByRole("definition").filter({ hasText: /^stub$/ })).toBeVisible();
    // The proxy sentence names the CDR this launch uses (#288).
    await expect(server).toContainText(
      "The proxy forwards it to the CDR configured for this launcher.",
    );
    await expectNoAxeViolations(app);
    // SMART App Launch 2.2, Conformance, "Metadata".
    const configuration = await openSamplePage(app, "SMART configuration");
    await expect(configuration.getByRole("term").filter({ hasText: /^services$/ })).toBeVisible();
    // A list value shows as chips.
    await expect(
      configuration
        .getByRole("list", { name: /^code_challenge_methods_supported: / })
        .getByRole("listitem"),
    ).toHaveText(["S256"]);
    // SMART App Launch 2.2, "Obtain access token": each member explained, expires_in as a date.
    const response = await openSamplePage(app, "Token response");
    await expect(response).toContainText("the authorization_code grant");
    await expect(response).toContainText(/Expires .* \(in (59 minutes|60 minutes|1 hour)\)/);
    await expect(response).toContainText("never paste it anywhere real");
    await expectNoAxeViolations(app);
    await expect(await openSamplePage(app, "Access token")).toContainText("RFC 9068 §2.2.3");
    await expect(await openSamplePage(app, "ID token")).toContainText("OpenID Connect Core 1.0 §2");
    // OpenID Connect Core 1.0 §5.3: the user, whose sub matches the id_token's.
    const user = await openSamplePage(app, "User");
    await expect(user.getByRole("status").filter({ hasText: /^UserInfo: / })).toHaveText(
      "UserInfo: answered status 200.",
    );
    await expect(user).toContainText("sub equals the id_token's sub");
    await expect(user.getByRole("definition").filter({ hasText: /^Maren Okafor$/ })).toBeVisible();
    await expectNoAxeViolations(app);
    // The EHR and its EHR_STATUS, and the episode's folder (SMART on openEHR, Context Selection).
    const ehr = await openSamplePage(app, "EHR");
    await expect(ehr.getByRole("status").filter({ hasText: /^EHR: / })).toHaveText(
      "EHR: answered status 200.",
    );
    await expect(ehr.getByRole("status").filter({ hasText: /^EHR_STATUS: / })).toHaveText(
      "EHR_STATUS: answered status 200.",
    );
    await expect(ehr.getByRole("term").filter({ hasText: /^is_queryable$/ })).toBeVisible();
    await expectNoAxeViolations(app);
    const episode = await openSamplePage(app, "Episode");
    await expect(episode).toContainText(`path=${encodeURIComponent(EPISODE_1)}`);
    await expect(episode.getByRole("definition").filter({ hasText: /^episode-1$/ })).toBeVisible();
    // The JSON view of a page, by keyboard (WCAG 2.2 SC 2.1.1).
    await episode.getByRole("tab", { name: "Fields" }).focus();
    await app.keyboard.press("ArrowRight");
    await expect(episode.getByRole("tab", { name: "JSON" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      episode.getByRole("region", { name: "Episode folder: response body" }),
    ).toContainText('"episode-1"');
    await expectNoAxeViolations(app);

    // SMART App Launch 2.2, "Refresh access token".
    const refresh = await openSamplePage(app, "Refresh token");
    await expect(refresh).toContainText("never paste it anywhere real");
    const firstToken = await app
      .getByRole("region", { name: "Refresh token (sealed)" })
      .textContent();
    const launch = sampleSection(app, "Launch status");
    await launch.getByRole("button", { name: "Refresh now" }).click();
    await expect(launch.getByRole("status").filter({ hasText: /^Refreshed / })).toBeVisible();
    await expect(app.getByRole("region", { name: "Refresh token (sealed)" })).not.toHaveText(
      firstToken ?? "",
    );
    await expect(await openSamplePage(app, "Token response")).toContainText(
      "the refresh_token grant",
    );
    const refreshed = await openSamplePage(app, "CDR");
    await expect(refreshed.getByRole("status").filter({ hasText: /^Server options: / })).toHaveText(
      "Server options: answered status 200.",
    );
    await expectNoAxeViolations(app);

    // WCAG 2.2 SC 1.4.10: every page reflows at 320 CSS px.
    await app.setViewportSize({ width: 320, height: 800 });
    for (const name of ["Overview", "Try the API", "Access token", "SMART configuration"]) {
      await openSamplePage(app, name);
      await expectNoPageScroll(app);
    }
    await expectNoAxeViolations(app);
  });

  test("shows a refused refresh plainly (RFC 6749 §5.2)", async ({ page, context }) => {
    await page.goto(
      "/?userType=patient&skipLogin=true&skipConsent=true&episodeMode=none&simulatedError=token-expired-refresh-token",
    );
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);
    const launch = sampleSection(app, "Launch status");
    await launch.getByRole("button", { name: "Refresh now" }).click();
    await expect(launch.getByRole("status").filter({ hasText: "The refresh failed." })).toHaveText(
      "The refresh failed.",
    );
    await expect(launch.getByRole("alert")).toContainText(
      "The token endpoint answered 400 with error invalid_grant",
    );
    await expect(launch.getByRole("alert")).toContainText("refresh_token is expired");
    await expect(
      sampleSection(app, "Overview").getByRole("link", { name: /^Episode/ }),
    ).toContainText("No episodeId in the token response.");
    await expect(await openSamplePage(app, "Episode")).toContainText(
      "The token response has no episodeId",
    );
    await expectNoAxeViolations(app);
  });

  test("shows one page at a time from a side menu, each with its own URL (#204)", async ({
    page,
    context,
  }) => {
    await page.goto("/");
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;
    await signInAndAllow(app);
    await chooseEpisode(app);
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);
    await app.setViewportSize({ width: 1440, height: 900 });

    // The header, the menu and the overview fit one screen at 1440 px.
    await expect(sampleSection(app, "Overview").getByRole("link", { name: /^User/ })).toContainText(
      "Maren Okafor (practitioner-01)",
    );
    expect(await app.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(
      900,
    );
    // The menu is a nav of plain links; the page on show is aria-current (WCAG 2.2 SC 1.3.1).
    const menu = app.getByRole("navigation", { name: SAMPLE_MENU });
    await expect(menu.getByRole("link")).toHaveText([
      "Overview",
      "Try the API",
      "Access token",
      "ID token",
      "Refresh token",
      "User",
      "EHR",
      "Episode",
      "CDR",
      "SMART configuration",
      "Token response",
    ]);
    await expect(menu.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expectNoAxeViolations(app);

    // By keyboard: the link opens its page and focus moves to the page's heading (SC 2.1.1, 2.4.3).
    await menu.getByRole("link", { name: "Access token" }).focus();
    await app.keyboard.press("Enter");
    await expect(app).toHaveURL(/\/sample-app\/?\?page=access-token$/);
    await expect(app).toHaveTitle(/^Access token: sample app · /);
    await expect(menu.getByRole("link", { name: "Access token" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(menu.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
    await expect(app.getByRole("heading", { level: 2, name: "Access token" })).toBeFocused();
    // From the heading, Tab reaches the page's first control and Shift+Tab goes back to the menu.
    await app.keyboard.press("Tab");
    await expect(
      sampleSection(app, "Access token").getByRole("tab", { name: "Fields" }),
    ).toBeFocused();
    await app.keyboard.press("Shift+Tab");
    await expect(menu.getByRole("link", { name: "Token response" })).toBeFocused();
    await menu.getByRole("link", { name: "CDR" }).click();
    await expect(app).toHaveURL(/\?page=cdr$/);
    await expectNoAxeViolations(app);

    // Back and forward move between pages; a reload keeps the page.
    await app.goBack();
    await expect(app).toHaveURL(/\?page=access-token$/);
    await expect(app.getByRole("heading", { level: 2, name: "Access token" })).toBeVisible();
    await app.goBack();
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await expect(app.getByRole("heading", { level: 2, name: "Overview" })).toBeVisible();
    await app.goForward();
    await expect(app).toHaveURL(/\?page=access-token$/);
    await app.reload();
    await waitForHydration(app);
    await expect(app.getByRole("heading", { level: 2, name: "Access token" })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Access token" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // A link names its page; an unknown page opens the overview.
    await app.goto("/sample-app/?page=episode");
    await expect(app.getByRole("heading", { level: 2, name: "Episode" })).toBeVisible();
    await app.goto("/sample-app/?page=nope");
    await expect(app.getByRole("heading", { level: 2, name: "Overview" })).toBeVisible();

    // On a phone the menu is one select at the top of the main area.
    await app.setViewportSize({ width: 390, height: 844 });
    await expect(menu.getByRole("link", { name: "CDR" })).toBeHidden();
    const select = menu.getByRole("combobox", { name: "Page" });
    await expect(select).toHaveValue("overview");
    await select.selectOption({ label: "SMART configuration" });
    await expect(app).toHaveURL(/\?page=smart-configuration$/);
    await expect(app.getByRole("heading", { level: 2, name: "SMART configuration" })).toBeVisible();
    await expect(select).toHaveValue("smart-configuration");
    await expectNoAxeViolations(app);
  });

  test("says when the tab holds no launch, and offers the ways to start one", async ({ page }) => {
    await page.goto("/sample-app/");
    await expect(page.getByText("No launch in this tab")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to the launcher" })).toBeVisible();
    await expectNoAxeViolations(page);
  });
});
