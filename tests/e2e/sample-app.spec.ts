// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { chooseEpisode } from "../e2e-support/episode";
import { expect, test, waitForHydration } from "../e2e-support/hydration";
import { openSection, sampleSection, sectionTrigger } from "../e2e-support/sample-app";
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

/** Opens a detail section and switches it to its JSON view. */
async function showJson(page: Page, name: string) {
  const section = await openSection(page, name);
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
    await chooseEpisode(app);
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);
    await expect(app).toHaveTitle(/^Sample app · /);
    await expect(app.getByRole("heading", { level: 1, name: "Sample app" })).toBeVisible();
    const summary = sampleSection(app, "Launch summary");
    await expect(summary.getByRole("definition").filter({ hasText: EHR_1 })).toBeVisible();
    await expect(summary.getByRole("definition").filter({ hasText: "EHR launch" })).toBeVisible();
    await expect(
      summary.getByRole("listitem").filter({ hasText: /^user\/aql-\*\.rs$/ }),
    ).toBeVisible();
    // The header of a closed section carries its one-line summary.
    await expect(sectionTrigger(app, "Access token")).toHaveAttribute("aria-expanded", "false");
    await expect(sectionTrigger(app, "Access token")).toContainText(
      /Valid, signature checked, expires in (59 minutes|1 hour)\./,
    );
    await expect((await openSection(app, "Access token")).getByRole("status")).toContainText(
      "Valid: the signature matches the issuer's key set",
    );
    await showJson(app, "Access token");
    await expect(app.getByRole("region", { name: "Access token claims" })).toContainText(
      `"ehrId": "${EHR_1}"`,
    );
    await showJson(app, "ID token");
    await expect(app.getByRole("region", { name: "ID token claims" })).toContainText(
      '"aud": "sample-app"',
    );
    await expectNoAxeViolations(app);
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
    await expect(page).toHaveTitle(/^Choose an episode \(simulated\)/);
    await chooseEpisode(page);

    await expect(page).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(page);
    const summary = sampleSection(page, "Launch summary");
    await expect(summary.getByRole("definition").filter({ hasText: EHR_1 })).toBeVisible();
    await expect(
      summary.getByRole("definition").filter({ hasText: "Standalone launch" }),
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
    await app.getByRole("button", { name: "Run the AQL query" }).click();
    await expect(app.getByRole("status").filter({ hasText: /^Ad-hoc AQL query: / })).toHaveText(
      "Ad-hoc AQL query: refused with status 403, error insufficient_scope.",
    );
    const calls = app.getByRole("region", { name: "Calls through the proxy" });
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
    await showJson(app, "Access token");
    await expect(app.getByRole("region", { name: "Access token claims" })).toContainText(
      '"sim_error": "request-expired-token"',
    );
    // Each read the app makes as it opens shows its own refusal; the rest of the page works.
    await expect(sectionTrigger(app, "Server")).toContainText(
      "Refused with status 401, error invalid_token.",
    );
    const server = await openSection(app, "Server");
    await expect(server.getByRole("status").filter({ hasText: /^Server options: / })).toHaveText(
      "Server options: refused with status 401, error invalid_token.",
    );
    const ehr = await openSection(app, "EHR in context");
    await expect(ehr.getByRole("status").filter({ hasText: /^EHR: / })).toHaveText(
      "EHR: refused with status 401, error invalid_token.",
    );
    await expect(
      server.getByRole("heading", { name: /WWW-Authenticate challenge \(Bearer/ }),
    ).toBeVisible();
    await app.getByRole("button", { name: "Read the EHR" }).click();
    await expect(app.getByRole("status").filter({ hasText: /^EHR read: / })).toHaveText(
      "EHR read: refused with status 401, error invalid_token.",
    );
    const calls = app.getByRole("region", { name: "Calls through the proxy" });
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
    await app.getByRole("button", { name: "Open all sections" }).click();
    const server = sampleSection(app, "Server");
    await expect(server.getByRole("status")).toHaveText("Server options: answered status 200.");
    await expect(server.getByRole("definition").filter({ hasText: /^stub$/ })).toBeVisible();
    // SMART App Launch 2.2, Conformance, "Metadata".
    const configuration = sampleSection(app, "SMART configuration");
    await expect(configuration.getByRole("term").filter({ hasText: /^services$/ })).toBeVisible();
    // A list value shows as chips.
    await expect(
      configuration
        .getByRole("list", { name: /^code_challenge_methods_supported: / })
        .getByRole("listitem"),
    ).toHaveText(["S256"]);
    // SMART App Launch 2.2, "Obtain access token": each member explained, expires_in as a date.
    const response = sampleSection(app, "Token response");
    await expect(response).toContainText("the authorization_code grant");
    await expect(response).toContainText(/Expires .* \(in (59 minutes|1 hour)\)/);
    await expect(response).toContainText("Sandbox only");
    await expect(sampleSection(app, "Access token")).toContainText("RFC 9068 §2.2.3");
    await expect(sampleSection(app, "ID token")).toContainText("OpenID Connect Core 1.0 §2");
    // OpenID Connect Core 1.0 §5.3: the user, whose sub matches the id_token's.
    const user = sampleSection(app, "User");
    await expect(user.getByRole("status")).toHaveText("UserInfo: answered status 200.");
    await expect(user).toContainText("sub equals the id_token's sub");
    await expect(user.getByRole("definition").filter({ hasText: /^Maren Okafor$/ })).toBeVisible();
    // The EHR and its EHR_STATUS, and the episode's folder (SMART on openEHR, Context Selection).
    const ehr = sampleSection(app, "EHR in context");
    await expect(ehr.getByRole("status").filter({ hasText: /^EHR: / })).toHaveText(
      "EHR: answered status 200.",
    );
    await expect(ehr.getByRole("status").filter({ hasText: /^EHR_STATUS: / })).toHaveText(
      "EHR_STATUS: answered status 200.",
    );
    await expect(ehr.getByRole("term").filter({ hasText: /^is_queryable$/ })).toBeVisible();
    const episode = sampleSection(app, "Episode in context");
    await expect(episode).toContainText(`path=${encodeURIComponent(EPISODE_1)}`);
    await expect(episode.getByRole("definition").filter({ hasText: /^episode-1$/ })).toBeVisible();
    // The JSON view of a panel, by keyboard (WCAG 2.2 SC 2.1.1).
    await episode.getByRole("tab", { name: "Readable" }).focus();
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
    const refresh = sampleSection(app, "Refresh token");
    await expect(refresh).toContainText("Sandbox only");
    const firstToken = await app
      .getByRole("region", { name: "Refresh token (sealed)" })
      .textContent();
    const summary = sampleSection(app, "Launch summary");
    await summary.getByRole("button", { name: "Refresh now" }).click();
    await expect(summary.getByRole("status").filter({ hasText: /^Refreshed / })).toBeVisible();
    await expect(response).toContainText("the refresh_token grant");
    await expect(app.getByRole("region", { name: "Refresh token (sealed)" })).not.toHaveText(
      firstToken ?? "",
    );
    await expect(server.getByRole("status")).toHaveText("Server options: answered status 200.");
    await expectNoAxeViolations(app);

    // WCAG 2.2 SC 1.4.10: every panel reflows at 320 CSS px.
    await app.setViewportSize({ width: 320, height: 800 });
    await expectNoPageScroll(app);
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
    const summary = sampleSection(app, "Launch summary");
    await summary.getByRole("button", { name: "Refresh now" }).click();
    await expect(summary.getByRole("status").filter({ hasText: "The refresh failed." })).toHaveText(
      "The refresh failed.",
    );
    await expect(summary.getByRole("alert")).toContainText(
      "The token endpoint answered 400 with error invalid_grant",
    );
    await expect(summary.getByRole("alert")).toContainText("refresh_token is expired");
    await expect(sectionTrigger(app, "Episode in context")).toContainText(
      "No episodeId in the token response.",
    );
    await expect(await openSection(app, "Episode in context")).toContainText(
      "The token response has no episodeId",
    );
    await expectNoAxeViolations(app);
  });

  test("puts the summary and the proxy calls first and folds the detail sections (#199)", async ({
    page,
    context,
  }) => {
    await page.goto("/?episodeMode=none");
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;
    await signInAndAllow(app);
    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);
    await app.setViewportSize({ width: 1440, height: 900 });

    // Every detail section starts closed, with its one-line summary in the header.
    const sections = [
      "Server",
      "SMART configuration",
      "Token response",
      "Access token",
      "ID token",
      "Refresh token",
      "User",
      "EHR in context",
      "Episode in context",
    ];
    for (const name of sections) {
      await expect(sectionTrigger(app, name)).toHaveAttribute("aria-expanded", "false");
    }
    await expect(sectionTrigger(app, "User")).toContainText("Maren Okafor (practitioner-01)");
    // The summary and the proxy calls fit the first screen; the closed page is under two.
    const calls = await sampleSection(app, "Calls through the proxy").boundingBox();
    expect((calls?.y ?? Number.POSITIVE_INFINITY) + (calls?.height ?? 0)).toBeLessThanOrEqual(900);
    expect(await app.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(1800);
    await expectNoAxeViolations(app);

    // The disclosure pattern by keyboard: Enter opens, Space closes (WCAG 2.2 SC 2.1.1).
    const server = sectionTrigger(app, "Server");
    await server.focus();
    await app.keyboard.press("Enter");
    await expect(server).toHaveAttribute("aria-expanded", "true");
    await expect(sampleSection(app, "Server").getByRole("status")).toHaveText(
      "Server options: answered status 200.",
    );
    await app.keyboard.press("Space");
    await expect(server).toHaveAttribute("aria-expanded", "false");
    await app.keyboard.press("Enter");

    // A jump link opens the section it names.
    const jumps = app.getByRole("navigation", { name: "On this page" });
    await jumps.getByRole("link", { name: "Access token" }).click();
    await expect(sectionTrigger(app, "Access token")).toHaveAttribute("aria-expanded", "true");
    await expectNoAxeViolations(app);

    // The open sections survive a reload of the tab.
    await app.reload();
    await waitForHydration(app);
    await expect(sectionTrigger(app, "Server")).toHaveAttribute("aria-expanded", "true");
    await expect(sectionTrigger(app, "Access token")).toHaveAttribute("aria-expanded", "true");
    await expect(sectionTrigger(app, "Token response")).toHaveAttribute("aria-expanded", "false");
    await app.getByRole("button", { name: "Close all sections" }).click();
    for (const name of sections) {
      await expect(sectionTrigger(app, name)).toHaveAttribute("aria-expanded", "false");
    }
  });

  test("says when the tab holds no launch, and offers the ways to start one", async ({ page }) => {
    await page.goto("/sample-app/");
    await expect(page.getByText("No launch in this tab")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to the launcher" })).toBeVisible();
    await expectNoAxeViolations(page);
  });
});
