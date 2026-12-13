// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { appConfigurationValue } from "../e2e-support/app-configuration";
import { arriveAtApp } from "../e2e-support/app-redirect";
import { expect, test } from "../e2e-support/hydration";
import { REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";
import { EHR_1 } from "../fixtures/launch-options";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const EPISODE_SCOPE = "launch/patient launch/episode patient/composition-*.rs";

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function authorizeUrl(issuer: string): Promise<string> {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: EPISODE_SCOPE,
    state: "e2e-state",
    aud: issuer,
    code_challenge: await s256(VERIFIER),
    code_challenge_method: "S256",
  });
  return `${issuer}/auth/authorize?${query.toString()}`;
}

/** A standalone launch of one EHR, signed in as one practitioner, with the consent screen shown. */
const FORM = `/?launchType=standalone&ehrIds=${EHR_1}&practitionerIds=practitioner-01&skipLogin=true`;

async function issuerOf(page: Page): Promise<string> {
  const value = appConfigurationValue(page, "iss");
  await expect(value).toHaveText(/\/sim\//);
  return (await value.textContent()) ?? "";
}

async function chooseEpisode(page: Page, name: string) {
  await page.getByRole("combobox", { name: "Episode" }).click();
  await page.getByRole("option", { name }).click();
}

test.describe("the episode mode of the launch form (#128)", () => {
  test("Ask during the launch shows the episode picker after consent", async ({ page }) => {
    await page.goto(FORM);
    await expect(page.getByRole("combobox", { name: "Episode" })).toHaveText(
      "Ask during the launch",
    );
    await expectNoAxeViolations(page);
    const issuer = await issuerOf(page);

    await page.goto(await authorizeUrl(issuer));
    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    await expect(page.getByRole("heading", { name: "Not granted" })).toHaveCount(0);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page).toHaveTitle(/^Choose an episode \(simulated\)/);
  });

  test("No episode gives another launch code, and consent withholds launch/episode with its reason", async ({
    page,
  }) => {
    await page.goto(FORM);
    const askIssuer = await issuerOf(page);
    await chooseEpisode(page, "No episode");
    await expect(page).toHaveURL(/episodeMode=none/);
    await expect(appConfigurationValue(page, "iss")).not.toHaveText(askIssuer);
    const issuer = await issuerOf(page);
    await expectNoAxeViolations(page);

    await page.reload();
    await expect(page.getByRole("combobox", { name: "Episode" })).toHaveText("No episode");

    await page.goto(await authorizeUrl(issuer));
    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    await expect(page.getByRole("heading", { name: "Not granted" })).toBeVisible();
    await expect(
      page.getByText(/launch\/episode: the launch options choose No episode/),
    ).toBeVisible();
    await expectNoAxeViolations(page);
    const query = await arriveAtApp(page, () =>
      page.getByRole("button", { name: "Allow" }).click(),
    );
    const response = await page.request.post(`${issuer}/auth/token`, {
      form: {
        grant_type: "authorization_code",
        code: query.get("code") ?? "",
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "my-app",
      },
    });
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.scope).toBe("launch/patient patient/composition-*.rs");
    expect(body.ehrId).toBe(EHR_1);
    expect(body).not.toHaveProperty("episodeId");
  });
});
