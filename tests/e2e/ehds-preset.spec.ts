// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Page } from "@playwright/test";
import { PERSON_ACCESS_SCOPE } from "../../src/lib/launch/presets";
import { fixedClock } from "../../src/server/clock";
import { decodeOptionsCode } from "../../src/server/launch/codec";
import { expectNoAxeViolations, pressTo } from "../e2e-support/a11y";
import { appConfigurationValue } from "../e2e-support/app-configuration";
import { expect, test } from "../e2e-support/hydration";
import { e2eSealingKeys } from "../e2e-support/keys";

// The Person access (EHDS) preset on the launch form (#236); no specification governs it.
const REDIRECT_URI = "https://app.example.test/callback";

function presetButton(page: Page) {
  return page.getByRole("button", { name: "Apply Person access (EHDS)" });
}

function presetStatus(page: Page) {
  return page.getByRole("group", { name: "Presets" }).getByRole("status");
}

function statusLine(page: Page) {
  return page.getByRole("region", { name: "Launch" }).getByRole("status");
}

test.describe("the Person access (EHDS) preset", () => {
  test("says which preset the form holds: none on first load, the preset once applied, none after a change", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(presetStatus(page)).toHaveText("No preset applied.");
    await expect(page.getByText(/holds the Person access \(EHDS\) preset/)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Undo preset" })).toHaveCount(0);
    await expectNoAxeViolations(page);

    await presetButton(page).click();
    await expect(presetStatus(page)).toContainText(
      "The form holds the Person access (EHDS) preset.",
    );
    // A press while the form holds the preset changes nothing, so the button says it is unavailable.
    await expect(presetButton(page)).toHaveAttribute("aria-disabled", "true");

    await page.getByRole("combobox", { name: "Launch type" }).click();
    await page.getByRole("option", { name: "Practitioner EHR launch" }).click();
    await expect(page.getByRole("combobox", { name: "Launch type" })).toHaveText(
      "Practitioner EHR launch",
    );
    await expect(presetStatus(page)).toHaveText("No preset applied.");
    await expect(page.getByText(/holds the Person access \(EHDS\) preset/)).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("is chosen with the keyboard and encodes a patient standalone launch with read-only scopes", async ({
    page,
  }) => {
    await page.goto("/");
    await pressTo(page, presetButton(page));
    await page.keyboard.press("Enter");

    await expect(presetStatus(page)).toContainText(
      "The form holds the Person access (EHDS) preset.",
    );
    await expect(page.getByRole("combobox", { name: "Launch type" })).toHaveText(
      "Patient standalone launch",
    );
    await expect(page).toHaveURL(/launchType=standalone/);
    await expect(page).toHaveURL(/userType=patient/);
    await expect(page).toHaveURL(/clientMode=registered/);
    // The client id and redirect URIs stay the developer's to enter.
    await expect(statusLine(page)).toContainText("2 problems: Client id, Redirect URIs.");
    await expectNoAxeViolations(page);

    await expect(page.getByRole("radio", { name: /^Public/ })).toBeChecked();
    await expect(page.getByRole("textbox", { name: "Allowed scopes" })).toHaveValue(
      PERSON_ACCESS_SCOPE,
    );
    await page.getByRole("textbox", { name: "Client id" }).fill("person-app");
    await page.getByRole("textbox", { name: "Redirect URIs" }).fill(REDIRECT_URI);
    await expectNoAxeViolations(page);
    await expect(statusLine(page)).toContainText("Ready. Patient standalone launch");

    const issuer = appConfigurationValue(page, "iss");
    await expect(issuer).toHaveText(/\/sim\//);
    const code = ((await issuer.textContent()) ?? "").split("/sim/")[1] ?? "";
    const options = await decodeOptionsCode(
      await e2eSealingKeys(),
      code,
      fixedClock(Math.floor(Date.now() / 1000)),
    );
    if (!options.ok) throw new Error(options.error.description);
    expect(options.value).toMatchObject({
      launchType: "standalone",
      userType: "patient",
      skipLogin: false,
      skipConsent: false,
      pkce: "s256-required",
      client: {
        mode: "registered",
        clientId: "person-app",
        scope: PERSON_ACCESS_SCOPE,
        redirectUris: [REDIRECT_URI],
        auth: { type: "public" },
      },
    });
    expect(options.value).not.toHaveProperty("simulatedError");
  });

  test("is undone with the keyboard, which puts the earlier launch settings back", async ({
    page,
  }) => {
    await page.goto("/?skipConsent=true&simulatedError=token-invalid-client");
    await expect(page.getByText(/^Simulated error: /)).toBeVisible();
    await presetButton(page).click();
    await expect(page.getByText(/^Simulated error: /)).toHaveCount(0);
    await expect(page.getByRole("switch", { name: "Skip the consent screen" })).not.toBeChecked();

    const undo = page.getByRole("button", { name: "Undo preset" });
    await pressTo(page, undo);
    await page.keyboard.press("Enter");
    await expect(presetStatus(page)).toHaveText(
      "The preset is undone: the earlier launch settings are back.",
    );
    await expect(undo).toHaveCount(0);
    await expect(presetButton(page)).toBeFocused();
    await expect(page.getByRole("combobox", { name: "Launch type" })).toHaveText(
      "Practitioner EHR launch",
    );
    await expect(page.getByRole("switch", { name: "Skip the consent screen" })).toBeChecked();
    await expect(
      page.getByText(
        /^Simulated error: Token: the client fails to authenticate \(invalid_client\)/,
      ),
    ).toBeVisible();
    await expect(page).not.toHaveURL(/clientMode=/);
    await expectNoAxeViolations(page);
  });
});
