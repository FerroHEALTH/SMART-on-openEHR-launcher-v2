// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Page } from "@playwright/test";
import { fixedClock } from "../../src/server/clock";
import { decodeLaunchValue, decodeOptionsCode } from "../../src/server/launch/codec";
import { expectNoAxeViolations } from "../e2e-support/a11y";
import { expect, test } from "../e2e-support/hydration";
import { e2eSealingKeys } from "../e2e-support/keys";
import { EHR_1 } from "../fixtures/launch-options";

// NOTE: no specification governs this: our own design (#286); a launch always carries the
// options the form shows, and while the encoding of an edit is pending the launch actions say
// why they wait, in text (WCAG 2.2 SC 1.4.1, SC 4.1.2).

const APP_LAUNCH_URL = "https://app.example.test/launch";
const UPDATING = /^Updating the launch for your change/;

function statusLine(page: Page) {
  return page.getByRole("region", { name: "Launch" }).getByRole("status");
}

function now() {
  return fixedClock(Math.floor(Date.now() / 1000));
}

/** Opens the launch options a standalone issuer carries, with the run's sealing key. */
async function optionsOfIssuer(iss: string) {
  const code = iss.split("/sim/")[1] ?? "";
  const options = await decodeOptionsCode(await e2eSealingKeys(), code, now());
  if (!options.ok) throw new Error(options.error.description);
  return options.value;
}

test.describe("a launch right after an edit (#286)", () => {
  test("waits for the edit while the clock is paused and says why in text", async ({ page }) => {
    await page.clock.install();
    await page.goto("/?launchType=standalone");
    await expect(statusLine(page)).toContainText("Ready.");
    // With the clock paused, the form never settles on the edit.
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
    await page.getByRole("switch", { name: "Skip the consent screen" }).click();

    await expect(statusLine(page)).toHaveText(UPDATING);
    const sampleApp = page.getByRole("button", { name: "Launch the sample app" });
    await expect(sampleApp).toHaveAttribute("aria-disabled", "true");
    await expect(sampleApp).toHaveAccessibleDescription(UPDATING);
    await expect(page.getByRole("link", { name: "Launch the sample app" })).toHaveCount(0);
    const copyIss = page.getByRole("button", { name: "Copy the iss" });
    await expect(copyIss).toHaveAttribute("aria-disabled", "true");
    await expect(copyIss).toHaveAccessibleDescription(UPDATING);
    const copyBase = page.getByRole("button", { name: "Copy the openEHR API base URL" });
    await expect(copyBase).toHaveAttribute("aria-disabled", "true");

    // A press while the edit is pending goes nowhere and copies nothing.
    await sampleApp.click({ force: true });
    await expect(page).toHaveURL(/^[^?]*\/\?/);

    await page.clock.runFor(1_000);
    await page.clock.resume();
    const link = page.getByRole("link", { name: "Launch the sample app" });
    await expect(link).toBeVisible();
    await expect(statusLine(page)).toContainText("Ready.");
    const href = (await link.getAttribute("href")) ?? "";
    const iss = new URL(href, "http://localhost").searchParams.get("iss") ?? "";
    expect(await optionsOfIssuer(iss)).toMatchObject({ skipConsent: true });
  });

  test("keeps Launch and Launch the sample app of an EHR launch unavailable while it waits", async ({
    page,
  }) => {
    await page.clock.install();
    await page.goto(`/?ehrIds=${EHR_1}&launchUrl=${encodeURIComponent(APP_LAUNCH_URL)}`);
    await expect(statusLine(page)).toContainText("Ready.");
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
    await page.getByRole("switch", { name: "Skip the consent screen" }).click();

    await expect(statusLine(page)).toHaveText(UPDATING);
    for (const name of ["Launch", "Launch the sample app"]) {
      const action = page.getByRole("button", { name, exact: true });
      await expect(action).toHaveAttribute("aria-disabled", "true");
      await expect(action).toHaveAccessibleDescription(UPDATING);
    }
    await expect(page.getByRole("button", { name: "Details" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  for (const [kind, search] of [
    ["a standalone launch", "launchType=standalone"],
    ["an EHR launch", `ehrIds=${EHR_1}&launchUrl=${encodeURIComponent(APP_LAUNCH_URL)}`],
  ] as const) {
    test(`passes axe while the encoding of an edit to ${kind} is pending`, async ({ page }) => {
      await page.goto(`/?${search}`);
      await expect(statusLine(page)).toContainText("Ready.");
      // The encoder's answer waits, so the form stays in its updating state for the scan; axe
      // needs a running clock, so this case holds the answer, not the clock.
      const held = Promise.withResolvers<void>();
      await page.route("**/_serverFn/**", async (route) => {
        if (route.request().method() === "POST") await held.promise;
        await route.continue();
      });
      await page.getByRole("switch", { name: "Skip the consent screen" }).click();
      await expect(statusLine(page)).toHaveText(UPDATING);
      await expectNoAxeViolations(page);
      held.resolve();
      await expect(statusLine(page)).toContainText("Ready.");
    });
  }

  test("carries the edit when a standalone launch follows the sample app link at once", async ({
    page,
  }) => {
    await page.goto("/?launchType=standalone");
    await expect(statusLine(page)).toContainText("Ready.");
    await page.getByRole("switch", { name: "Skip the consent screen" }).click();
    // No wait: the link waits for the edit's encoding and is then followed.
    await page.getByRole("link", { name: "Launch the sample app" }).click();
    await expect(page).toHaveURL(/\/sample-app\/launch\?/);
    const iss = new URL(page.url()).searchParams.get("iss") ?? "";
    expect(await optionsOfIssuer(iss)).toMatchObject({ skipConsent: true });
  });

  test("carries the edit when an EHR launch presses Launch at once", async ({ page, context }) => {
    await page.goto(`/?ehrIds=${EHR_1}&launchUrl=${encodeURIComponent(APP_LAUNCH_URL)}`);
    await expect(statusLine(page)).toContainText("Ready.");
    // Launch opens the app's launch URL in a new tab; the test's app does not exist, so the
    // new tab's URL is read and nothing is loaded.
    await context.route("https://app.example.test/**", (route) =>
      route.fulfill({ status: 200, body: "app" }),
    );
    await page.getByRole("switch", { name: "Skip the consent screen" }).click();
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch", exact: true }).click();
    const tab = await opened;
    await tab.waitForURL(/^https:\/\/app\.example\.test\/launch\?/);
    const launch = new URL(tab.url()).searchParams.get("launch") ?? "";
    const decoded = await decodeLaunchValue(await e2eSealingKeys(), launch, now());
    if (!decoded.ok) throw new Error(decoded.error.description);
    expect(decoded.value.options.skipConsent).toBe(true);
  });
});
