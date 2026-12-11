// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "../e2e-support/hydration";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

/**
 * Asserts that `name` is one radiogroup with its description, with no second group of the same
 * name around it (WCAG 2.2 SC 1.3.1 Info and Relationships, 4.1.2 Name, Role, Value).
 */
async function expectOneRadioGroup(page: Page, name: string, description: string | RegExp) {
  const group = page.getByRole("radiogroup", { name, exact: true });
  await expect(group).toHaveCount(1);
  await expect(group).toHaveAccessibleName(name);
  await expect(group).toHaveAccessibleDescription(description);
  await expect(page.getByRole("group", { name, exact: true })).toHaveCount(0);
}

test.describe("the radio groups of the launch form (WCAG 2.2 SC 1.3.1, 4.1.2)", () => {
  test("names each radio group of the client registration once, with its description", async ({
    page,
  }) => {
    await page.goto("/?tab=client&clientMode=registered&clientType=confidential-asymmetric");
    await expect(page.getByRole("tab", { name: "Client registration" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await expectOneRadioGroup(page, "Client mode", "");
    await expectOneRadioGroup(page, "Client type", "");
    await expectOneRadioGroup(
      page,
      "PKCE",
      "SMART App Launch requires PKCE; SMART on openEHR lets a confidential client leave it out.",
    );
    await expectOneRadioGroup(
      page,
      "Client assertion audience",
      "The aud your signed JWT must carry, as one value.",
    );

    // The radios sit directly in their group, with no unnamed group per choice in between.
    await expect(page.getByRole("radiogroup", { name: "Client type" })).toMatchAriaSnapshot(`
      - radiogroup "Client type":
        - radio "Public"
        - text: Public
        - paragraph: No credential; PKCE protects the code.
        - radio "Confidential with a client secret"
        - text: Confidential with a client secret
        - paragraph: /client_secret_basic/
        - radio "Confidential with a signed JWT" [checked]
        - text: Confidential with a signed JWT
        - paragraph: /private_key_jwt/
    `);
    await expectNoAxeViolations(page);
  });

  test("names the CDR login radio group once, with its description", async ({ page }) => {
    await page.goto("/?launchType=standalone");
    await page.getByRole("button", { name: "More options" }).click();
    await expect(page.getByLabel("CDR base URL")).toBeVisible();

    await expectOneRadioGroup(page, "CDR login", /^(Sent once to the check|This launcher reaches)/);
    await expectNoAxeViolations(page);
  });
});
