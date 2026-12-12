// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Page } from "@playwright/test";
import { PERSON_ACCESS_SCOPE } from "../../src/lib/launch/presets";
import { expectNoAxeViolations, pressTo } from "../e2e-support/a11y";
import { expect, test, waitForHydration } from "../e2e-support/hydration";
import { sampleSection } from "../e2e-support/sample-app";
import { EHR_1 } from "../fixtures/launch-options";

// The launch bar offers the sample app only when authorize would accept its client (#241); no
// specification governs the offer: our own design. Authorize matches a registered client_id and
// redirect_uri exactly (RFC 6749 §3.1.2.4).
const APP_REDIRECT = "https://app.example.test/callback";
const NOTE = /^The sample app cannot launch with this registered client\./;

function bar(page: Page) {
  return page.getByRole("region", { name: "Launch" });
}

function sampleAppLink(page: Page) {
  return bar(page).getByRole("link", { name: "Launch the sample app" });
}

function useSampleAppClient(page: Page) {
  return bar(page).getByRole("button", { name: "Use the sample app’s client" });
}

/** The Person access (EHDS) preset with the developer's own registered client. */
async function presetWithOwnClient(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Apply Person access (EHDS)" }).click();
  await page.getByRole("tab", { name: /^Client registration/ }).click();
  await page.getByRole("textbox", { name: "Client id" }).fill("person-app");
  await page.getByRole("textbox", { name: "Redirect URIs" }).fill(APP_REDIRECT);
  await page.getByRole("tab", { name: "Launch", exact: true }).click();
  await expect(bar(page).getByRole("status").first()).toContainText(
    "Ready. Patient standalone launch, registered client.",
  );
}

test.describe("the sample app and the client in the launch options", () => {
  test("an open client launches the sample app, with no note", async ({ page }) => {
    await page.goto("/?launchType=standalone");
    await expect(sampleAppLink(page)).toBeVisible();
    await expect(bar(page).getByText(NOTE)).toHaveCount(0);
    await expect(useSampleAppClient(page)).toHaveCount(0);
    await sampleAppLink(page).click();
    await expect(page).toHaveTitle(/^Sign in \(simulated\)/);
  });

  test("a registered client of the app's own gets the note, and the fill makes the sample app launch", async ({
    page,
  }) => {
    await presetWithOwnClient(page);
    // No sample-app launch that authorize would refuse.
    await expect(sampleAppLink(page)).toHaveCount(0);
    const note = bar(page).getByText(NOTE);
    await expect(note).toContainText("the client id “person-app”");
    await expect(note).toContainText("no redirect URI that is the sample app’s");
    await expect(note).toContainText("/sample-app/callback");
    await expectNoAxeViolations(page);

    // By keyboard: the offer is in the tab order, and the focus lands on what changed.
    await pressTo(page, useSampleAppClient(page));
    await page.keyboard.press("Enter");
    const confirmation = bar(page)
      .getByRole("status")
      .filter({ hasText: /^The client registration now uses the sample app’s client/ });
    await expect(confirmation).toBeFocused();
    await expect(note).toHaveCount(0);
    await expect(page).toHaveURL(/clientId=sample-app/);
    // The link waits for the settled options to be encoded, so the scan sees the bar at rest.
    await expect(sampleAppLink(page)).toBeVisible();
    await expectNoAxeViolations(page);

    await page.getByRole("tab", { name: /^Client registration/ }).click();
    await expect(page.getByRole("textbox", { name: "Client id" })).toHaveValue("sample-app");
    const origin = new URL(page.url()).origin;
    await expect(page.getByRole("textbox", { name: "Redirect URIs" })).toHaveValue(
      `${APP_REDIRECT}\n${origin}/sample-app/callback`,
    );
    await expect(page.getByRole("textbox", { name: "Allowed scopes" })).toHaveValue(
      PERSON_ACCESS_SCOPE,
    );
    await page.getByRole("tab", { name: "Launch", exact: true }).click();

    await sampleAppLink(page).click();
    await expect(page).toHaveTitle(/^Sign in \(simulated\)/);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    await page.getByRole("button", { name: "Allow" }).click();

    await expect(page).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(page);
    await expect(
      sampleSection(page, "Launch status").getByRole("definition").filter({ hasText: EHR_1 }),
    ).toBeVisible();
    // The token check is the last read of the overview, so the scan sees the page at rest.
    await expect(
      sampleSection(page, "Overview").getByRole("link", { name: /^Access token/ }),
    ).toContainText("Valid: the signature matches the issuer's key set");
    await expectNoAxeViolations(page);
  });

  test("an EHR launch with a registered client of the app's own offers no sample-app button", async ({
    page,
  }) => {
    await page.goto(
      `/?clientMode=registered&clientId=person-app&redirectUris=${encodeURIComponent(APP_REDIRECT)}&scope=launch%20openid`,
    );
    await expect(bar(page).getByText(NOTE)).toBeVisible();
    await expect(bar(page).getByRole("button", { name: "Launch the sample app" })).toHaveCount(0);
    await useSampleAppClient(page).click();
    await expect(bar(page).getByRole("button", { name: "Launch the sample app" })).toBeVisible();
    await expectNoAxeViolations(page);
  });
});
