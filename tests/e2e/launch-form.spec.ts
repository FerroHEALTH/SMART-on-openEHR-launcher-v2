// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { appConfigurationRow, appConfigurationValue } from "../e2e-support/app-configuration";
import { expect, test } from "../e2e-support/hydration";
import { EHR_1, EPISODE_1, testPublicJwks } from "../fixtures/launch-options";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const APP_LAUNCH_URL = "https://app.example.test/launch";
const REPEATED_JWKS = '{"keys":[{"kty":"RSA","kty":"EC","n":"AQAB","e":"AQAB"}]}';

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

/** Picks a launch type in the select with the keyboard. */
async function chooseLaunchType(page: Page, name: string) {
  await page.getByRole("combobox", { name: "Launch type" }).click();
  await page.getByRole("option", { name }).click();
}

function statusLine(page: Page) {
  return page.getByRole("region", { name: "Launch" }).getByRole("status");
}

test.describe("the launch form", () => {
  test("launches an EHR launch with the keyboard alone (WCAG 2.1.1)", async ({ page, context }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: "SMART on openEHR launcher" }),
    ).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Launch type" })).toHaveText(
      "Practitioner EHR launch",
    );
    const launchUrl = page.getByRole("textbox", { name: "Your app's launch URL" });
    await tabTo(page, launchUrl);
    await page.keyboard.type(APP_LAUNCH_URL);

    const browse = page.getByRole("button", { name: "Browse EHRs" });
    await tabTo(page, browse);
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("searchbox", { name: "Search EHRs" })).toBeFocused();
    await page.keyboard.type("lotte");
    // An EHR launch opens one EHR, so the dialog offers radio items.
    const lotte = dialog.getByRole("radio", { name: /^Select Lotte Brandsma/ });
    await tabTo(page, lotte);
    await page.keyboard.press("Space");
    await expect(lotte).toBeChecked();
    await tabTo(page, dialog.getByRole("button", { name: "Use this EHR" }));
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(browse).toBeFocused();

    const episode = page.getByRole("combobox", { name: "Episode" });
    await tabTo(page, episode);
    await page.keyboard.press("Enter");
    // With no episode chosen the form asks during the launch, so that option has the focus.
    await expect(page.getByRole("option", { name: "Ask during the launch" })).toBeFocused();
    // Radix moves the focus after the key is up, so the journey waits for each step.
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("option", { name: /Cardiology outpatient episode/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/episodeId=episodes%2Fepisode-1/);
    await expect(statusLine(page)).toContainText("Ready. Practitioner EHR launch, open client.");

    // The app is not served in this test, so its page is answered here.
    await context.route(`${APP_LAUNCH_URL}?**`, (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>App</title>" }),
    );
    const launch = page.getByRole("button", { name: "Launch", exact: true });
    // A shift-tab round trip keeps the order logical in both directions (WCAG 2.4.3).
    await tabTo(page, launch);
    await page.keyboard.press("Shift+Tab");
    // The last value of "Configure your app with these values" comes before Launch.
    await expect(page.getByRole("button", { name: "Copy the aud" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(launch).toBeFocused();
    const opened = context.waitForEvent("page");
    await page.keyboard.press("Enter");
    const app = await opened;
    await app.waitForLoadState();
    const toast = page.getByRole("listitem").filter({ hasText: "Your app opened in a new tab" });
    // The scan reads the toast once its entry animation has finished.
    await expect(toast).toHaveCSS("opacity", "1");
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

  test("lists the values an EHR launch configures the app with (#269; sal app-launch, Launch App: EHR Launch)", async ({
    page,
  }) => {
    await page.goto(`/?launchUrl=${encodeURIComponent(APP_LAUNCH_URL)}&ehrIds=${EHR_1}`);
    const origin = new URL(page.url()).origin;
    await expect(appConfigurationValue(page, "Launch URL")).toHaveText(APP_LAUNCH_URL);
    await expect(appConfigurationValue(page, "iss")).toHaveText(origin);
    await expect(appConfigurationValue(page, "launch")).not.toBeEmpty();
    await expect(appConfigurationValue(page, "aud")).toHaveText(`${origin}/openehr/rest/v1`);
    await expect(appConfigurationRow(page, "client_id")).toContainText("Any value");
    await expect(appConfigurationRow(page, "scope")).toContainText("include launch");
    await expect(appConfigurationRow(page, "PKCE")).toContainText("S256");
    await expect(page.getByRole("button", { name: "Copy the launch", exact: true })).toBeVisible();
    await expectNoAxeViolations(page);

    // Without a launch URL the row says what is missing, in one sentence.
    await page.getByRole("textbox", { name: "Your app's launch URL" }).fill("");
    await expect(appConfigurationRow(page, "Launch URL")).toContainText(
      "Enter your app's launch URL in step 1, Your app.",
    );
  });

  test("keeps the full launch URL, the decoded launch context and the launch value in the details sheet", async ({
    page,
  }) => {
    await page.goto(
      `/?launchUrl=${encodeURIComponent(APP_LAUNCH_URL)}&ehrIds=${EHR_1}&episodeId=${EPISODE_1}`,
    );
    await page.getByRole("button", { name: "Details" }).click();
    const sheet = page.getByRole("dialog", { name: "Launch details" });
    await expect(sheet).toBeVisible();
    // The scan reads the sheet once its entry animation has finished.
    await expect(sheet).toHaveCSS("opacity", "1");
    await expect(sheet.getByRole("definition").first()).toContainText(`${APP_LAUNCH_URL}?iss=`);
    await expect(
      sheet.getByRole("term").filter({ hasText: "Launch context: ehrId" }),
    ).toBeVisible();
    await expect(sheet.getByRole("definition").filter({ hasText: EPISODE_1 })).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Copy the launch", exact: true })).toBeVisible();
    await expect(sheet.getByRole("term").filter({ hasText: /^iss$/ })).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Details" })).toBeFocused();
  });

  test("says on the copy button and in a toast when the browser refuses the clipboard (WCAG 4.1.3)", async ({
    page,
  }) => {
    const logged: string[] = [];
    page.on("console", (message) => logged.push(message.text()));
    await page.addInitScript(() => {
      Object.defineProperty(Clipboard.prototype, "writeText", {
        value: () => Promise.reject(new DOMException("denied", "NotAllowedError")),
      });
    });
    await page.goto(`/?launchUrl=${encodeURIComponent(APP_LAUNCH_URL)}&ehrIds=${EHR_1}`);
    await page.getByRole("button", { name: "Copy the iss" }).click();
    const failed = page.getByRole("button", {
      name: "Could not copy the iss: select it and copy it by hand",
    });
    await expect(failed).toBeVisible();
    await expect(failed).toBeFocused();
    const toast = page.getByRole("listitem").filter({ hasText: "Could not copy the iss" });
    await expect(toast).toBeVisible();
    await expect(toast).toHaveCSS("opacity", "1");
    expect(logged.filter((text) => text.includes("denied"))).toEqual([]);
    await expectNoAxeViolations(page);
  });

  test("keeps the options in the URL, so a reload restores them (WCAG 3.3.7)", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("textbox", { name: "Your app's launch URL" }).fill(APP_LAUNCH_URL);
    await page.getByRole("button", { name: "Browse EHRs" }).click();
    await page
      .getByRole("dialog")
      .getByRole("radio", { name: /^Select Lotte Brandsma/ })
      .click();
    await page.getByRole("dialog").getByRole("button", { name: "Use this EHR" }).click();
    await page.getByRole("switch", { name: "Skip the consent screen" }).click();
    await expect(page).toHaveURL(/skipConsent=true/);
    await expect(page).toHaveURL(new RegExp(`ehrIds=${EHR_1}`));
    await expect(page).not.toHaveURL(/clientMode=/);

    await page.reload();
    await expect(page.getByRole("textbox", { name: "Your app's launch URL" })).toHaveValue(
      APP_LAUNCH_URL,
    );
    await expect(page.getByRole("button", { name: "Remove Lotte Brandsma" })).toBeVisible();
    await expect(page.getByRole("switch", { name: "Skip the consent screen" })).toBeChecked();
    await expect(statusLine(page)).toContainText("Ready.");
  });

  test("keeps a link followed before the options reach the URL on the page it opened (#283)", async ({
    page,
  }) => {
    await page.clock.install();
    await page.goto("/?launchType=standalone");
    // With the clock paused, the form's write of the change to the URL stays pending.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
    // The sample app's code waits, so the form is still on the page when that write fires.
    const code = Promise.withResolvers<void>();
    await page.route("**/*.js", async (route) => {
      await code.promise;
      await route.continue();
    });
    await page.getByRole("switch", { name: "Skip the consent screen" }).click();
    await page.getByRole("link", { name: "Launch the sample app" }).click();
    await expect(page).toHaveURL(/\/sample-app\/launch\?/);
    await page.clock.runFor(5_000);
    await page.clock.resume();
    code.resolve();
    await expect(page).toHaveTitle(/^Sign in \(simulated\)/);
  });

  test("never writes the client secret to the page URL", async ({ page }) => {
    await page.goto("/?clientMode=registered&clientType=confidential-symmetric");
    await page.getByRole("textbox", { name: "Client secret" }).fill("sandbox-secret-Zq7wX2");
    await page.getByRole("textbox", { name: "Client id" }).fill("my-app");
    await expect(page).toHaveURL(/clientId=my-app/);
    expect(page.url()).not.toContain("sandbox-secret");
    await expectNoAxeViolations(page);
  });

  test("lists the problems after Launch, focuses the first and marks each field", async ({
    page,
  }) => {
    await page.goto("/");
    // An empty form can launch the sample app with the first fixture EHR (#28), so the journey
    // removes the EHR and types a launch URL that cannot be opened.
    await expect(statusLine(page)).toContainText("Launch needs your app’s launch URL.");
    await page.getByRole("button", { name: "Remove Lotte Brandsma" }).click();
    await page
      .getByRole("textbox", { name: "Your app's launch URL" })
      .fill("ftp://app.example.test");
    // The problems are listed in the order the page shows their fields.
    await expect(statusLine(page)).toContainText("2 problems: Launch URL, EHR.");
    // Nothing is shown next to a field before the first submit.
    await expect(page.getByText(/must be an absolute https URL/)).toHaveCount(0);

    await page.getByRole("button", { name: "Launch", exact: true }).click();
    const launchUrl = page.getByRole("textbox", { name: "Your app's launch URL" });
    await expect(launchUrl).toBeFocused();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "An EHR launch opens with one EHR: pick exactly one EHR" }),
    ).toBeVisible();
    await expect(launchUrl).toHaveAccessibleDescription(
      /must be an absolute https URL, or http on localhost/,
    );
    await expectNoAxeViolations(page);

    // A problem in the status line moves focus to its field.
    await statusLine(page).getByRole("button", { name: "EHR" }).click();
    await expect(page.getByRole("button", { name: "Browse EHRs" })).toBeFocused();
    await statusLine(page).getByRole("button", { name: "Launch URL" }).click();
    await expect(launchUrl).toBeFocused();
    await launchUrl.fill("javascript:alert(1)");
    await expect(launchUrl).toHaveAccessibleDescription(
      /must be an absolute https URL, or http on localhost/,
    );
  });

  test("names the scope token the grammar refuses and lists the field", async ({ page }) => {
    await page.goto("/?launchType=standalone&clientMode=registered&clientId=my-app");
    await page.getByRole("textbox", { name: "Redirect URIs" }).fill("https://app.example.test/cb");
    await page
      .getByRole("textbox", { name: "Allowed scopes" })
      .fill("launch patient/composition-*.rx");
    await page.getByRole("button", { name: "Copy the iss" }).click();

    const scope = page.getByRole("textbox", { name: "Allowed scopes" });
    await expect(scope).toBeFocused();
    await expect(scope).toHaveAccessibleDescription(/patient\/composition-\*\.rx/);
    await expect(statusLine(page)).toContainText("1 problem: Allowed scopes.");
    await expectNoAxeViolations(page);
  });

  test("explains the proxy's simulated token errors in the field's help text", async ({ page }) => {
    await page.goto("/");
    const field = page.getByRole("combobox", { name: "Simulated error" });
    // A step error's label names its step and error, so it carries no help text (U4).
    await expect(field).toHaveAccessibleDescription("");
    await field.click();
    await page
      .getByRole("option", { name: "Proxy: the access token has expired (invalid_token)" })
      .click();
    await expect(field).toHaveAccessibleDescription(
      /proxy then refuses every call with 401 invalid_token, as for an expired token/,
    );
    await expect(
      page.getByText(/^Simulated error: Proxy: the access token has expired/),
    ).toBeVisible();
    await expect(page).toHaveURL(/simulatedError=request-expired-token/);
    await expectNoAxeViolations(page);
  });

  test("gives a standalone launch an issuer to copy, with a discovery document", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await chooseLaunchType(page, "Patient standalone launch");
    await expect(page.getByRole("textbox", { name: "Your app's launch URL" })).toHaveCount(0);
    await page.getByRole("combobox", { name: "Simulated error" }).click();
    await page
      .getByRole("option", { name: /invalid_scope/ })
      .first()
      .click();
    await expect(page.getByText(/^Simulated error: /)).toBeVisible();
    await expectNoAxeViolations(page);

    const issuerValue = appConfigurationValue(page, "iss");
    await expect(issuerValue).toHaveText(/\/sim\//);
    const issuer = (await issuerValue.textContent()) ?? "";
    await expect(appConfigurationValue(page, "Discovery URL")).toHaveText(
      `${issuer}/.well-known/smart-configuration`,
    );
    await expect(appConfigurationRow(page, "scope")).toContainText("include launch/patient");

    await page.getByRole("button", { name: "Copy the iss" }).click();
    const toast = page.getByRole("listitem").filter({ hasText: "iss copied" });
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
    await expect(page.getByRole("button", { name: "Browse EHRs" })).toHaveCount(0);
    await expect(page.getByRole("switch")).toHaveCount(0);
    const issuer = appConfigurationValue(page, "iss");
    await expect(issuer).toHaveText(/\/sim\//);
    // sal backend-services: the token URL, the client id, the assertion aud and the scopes.
    const iss = (await issuer.textContent()) ?? "";
    await expect(appConfigurationValue(page, "Token URL")).toHaveText(`${iss}/auth/token`);
    await expect(appConfigurationValue(page, "client_id")).toHaveText("my-service");
    await expect(appConfigurationValue(page, "Client assertion aud")).toHaveText(
      `${iss}/auth/token`,
    );
    await expect(appConfigurationValue(page, "scope")).toHaveText("system/composition-*.rs");
    await expect(appConfigurationRow(page, "Client authentication")).toContainText(
      "private_key_jwt",
    );
    await expect(appConfigurationRow(page, "redirect_uri")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Details" })).toHaveCount(0);
    await expect(page.getByText("A backend service is always a registered client")).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("offers the client assertion audience, naming the source of each choice (decision T10)", async ({
    page,
  }) => {
    const search = new URLSearchParams({
      launchType: "backend-service",
      clientId: "my-service",
      scope: "system/composition-*.rs",
      jwksUrl: "https://service.example.test/jwks",
      assertionAudience: "rfc10070",
    });
    await page.goto(`/?${search.toString()}`);
    const group = page.getByRole("radiogroup", { name: "Client assertion audience" });
    await expect(page.getByText("The aud your signed JWT must carry, as one value.")).toBeVisible();
    await expect(group).toHaveAccessibleDescription(
      "The aud your signed JWT must carry, as one value.",
    );
    const issuerOnly = group.getByRole("radio", { name: "Issuer only" });
    await expect(issuerOnly).toBeChecked();
    await expect(issuerOnly).toHaveAccessibleDescription(/RFC 10070/);
    const tokenOnly = group.getByRole("radio", { name: "Token endpoint only" });
    await expect(tokenOnly).toHaveAccessibleDescription(/SMART App Launch 2\.2/);
    await tokenOnly.click();
    await expect(page).toHaveURL(/assertionAudience=smart-2\.2/);
    await group.getByRole("radio", { name: "Issuer or token endpoint" }).click();
    await expect(page).not.toHaveURL(/assertionAudience=/);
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
    await expectNoAxeViolations(page);
  });

  test("refuses a JWKS typed with a repeated member and names the member (RFC 8259 §4)", async ({
    page,
  }) => {
    await page.goto(
      "/?launchType=backend-service&clientId=my-service&scope=system/composition-*.rs",
    );
    const jwks = page.getByRole("textbox", { name: "JWKS", exact: true });
    await jwks.fill(REPEATED_JWKS);
    await expect(page).toHaveURL(/jwks=/);
    await page.getByRole("button", { name: "Copy the iss" }).click();
    await expect(jwks).toHaveAttribute("aria-invalid", "true");
    await expect(jwks).toHaveAccessibleDescription(/The JWKS repeats the member `kty`/);
    await expectNoAxeViolations(page);

    // The page URL keeps the text as typed, so a reload still sees the repeated member.
    await page.reload();
    await expect(jwks).toHaveValue(REPEATED_JWKS);
    await page.getByRole("button", { name: "Copy the iss" }).click();
    await expect(jwks).toHaveAccessibleDescription(/The JWKS repeats the member `kty`/);
  });

  test("refuses a JWKS with a repeated member written into a shared link", async ({ page }) => {
    await page.goto(
      `/?launchType=backend-service&clientId=my-service&scope=system/composition-*.rs&jwks=${encodeURIComponent(REPEATED_JWKS)}`,
    );
    const jwks = page.getByRole("textbox", { name: "JWKS", exact: true });
    await expect(jwks).toHaveValue(REPEATED_JWKS);
    // Only valid options are encoded, so the refused key set gives no issuer.
    await expect(appConfigurationRow(page, "iss")).toContainText(
      "Fix the problems the status line lists to get the issuer.",
    );
    await page.getByRole("button", { name: "Copy the iss" }).click();
    await expect(jwks).toHaveAccessibleDescription(/The JWKS repeats the member `kty`/);
  });

  test("reflows at 320 CSS px without horizontal scrolling (WCAG 1.4.10)", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`/?launchUrl=${encodeURIComponent(APP_LAUNCH_URL)}&ehrIds=${EHR_1}`);
    await expect(statusLine(page)).toContainText("Ready.");
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    expect(await overflow()).toBeLessThanOrEqual(0);
    await expectNoAxeViolations(page);
    // The registration fields open in place under the client mode, and reflow too.
    await page.getByRole("radio", { name: "Registered client" }).click();
    await expect(page.getByRole("textbox", { name: "Client id" })).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await expectNoAxeViolations(page);
  });
});
