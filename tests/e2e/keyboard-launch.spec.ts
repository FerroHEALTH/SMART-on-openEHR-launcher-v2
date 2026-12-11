// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { FrameLocator, Locator, Page } from "@playwright/test";
import { obscuredFocusStops, pressTo } from "../e2e-support/a11y";
import { expect, test, waitForHydration } from "../e2e-support/hydration";
import { SAMPLE_MENU } from "../e2e-support/sample-app";

// Keyboard-only launches from the form to the sample app (WCAG 2.2 SC 2.1.1, 2.4.3, 2.4.11; #29).
type Target = Page | FrameLocator;

/** Presses ArrowDown in a radio group until `target` is checked, as a keyboard user would. */
async function arrowTo(page: Page, target: Locator, limit = 12) {
  for (let step = 0; step < limit; step += 1) {
    if (await target.isChecked()) return;
    await page.keyboard.press("ArrowDown");
  }
  await expect(target).toBeChecked();
}

/** Moves through the radio group of `target` by Tab and the arrow keys, then checks it. */
async function chooseRadio(page: Page, target: Target, name: RegExp) {
  const radio = target.getByRole("radio", { name });
  await expect(radio).toBeVisible();
  // The group is one tab stop: its checked radio, or its first when none is checked.
  const checked = target.locator("input[type=radio]:checked");
  const stop = (await checked.count()) > 0 ? checked : target.getByRole("radio");
  await pressTo(page, stop.first());
  await arrowTo(page, radio);
}

/** Walks the simulated steps by keyboard until the sample app opens in `target`. */
async function stepsByKeyboard(page: Page, target: Target) {
  const heading = target.getByRole("heading", { level: 1 });
  const step = heading.filter({ hasText: /^(Sign in to|Allow client|Choose )/ });
  // The app's launch status shows once the app holds its tokens.
  const launched = target.getByRole("region", { name: "Launch status", exact: true });
  for (let count = 0; count < 5; count += 1) {
    await expect(step.or(launched)).toBeVisible({ timeout: 20_000 });
    if (await launched.isVisible()) return;
    const text = (await step.textContent()) ?? "";
    if (text === "Sign in to the simulated EHR") {
      await chooseRadio(page, target, /Maren Okafor/);
      await pressTo(page, target.getByRole("button", { name: "Sign in" }));
    } else if (text.startsWith("Allow client")) {
      await pressTo(page, target.getByRole("button", { name: "Allow" }));
    } else if (text.startsWith("Choose the episode")) {
      await chooseRadio(page, target, /Cardiology outpatient episode/);
      await pressTo(page, target.getByRole("button", { name: "Continue" }));
    } else {
      await chooseRadio(page, target, /Lotte Brandsma/);
      await pressTo(page, target.getByRole("button", { name: "Continue" }));
    }
    await page.keyboard.press("Enter");
    await expect(heading.filter({ hasText: text })).toHaveCount(0);
  }
  await expect(launched).toBeVisible();
}

/** Opens Try the API from the sample app's menu and runs the AQL query, by keyboard. */
async function runQueryByKeyboard(page: Page, app: Target) {
  const menu = app.getByRole("navigation", { name: SAMPLE_MENU });
  const link = menu.getByRole("link", { name: "Try the API", exact: true });
  if (await link.isVisible()) {
    await pressTo(page, link);
    await page.keyboard.press("Enter");
  } else {
    // Below lg the menu is a native select; typing a page's first letters picks it.
    await pressTo(page, menu.getByRole("combobox", { name: "Page" }));
    await page.keyboard.type("Try");
  }
  const run = app.getByRole("button", { name: "Run the AQL query" });
  await pressTo(page, run);
  await page.keyboard.press("Enter");
  await expect(app.getByRole("status").filter({ hasText: /^Ad-hoc AQL query: / })).toHaveText(
    /^Ad-hoc AQL query: answered status 200 with \d+ rows?\.$/,
  );
}

test.describe("keyboard-only launches (WCAG 2.2 SC 2.1.1)", () => {
  for (const width of [768, 1440]) {
    test(`no control the launch page focuses sits under the sticky launch bar at ${width} px (SC 2.4.11)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 700 });
      await page.goto("/?launchType=standalone");
      expect(await obscuredFocusStops(page)).toEqual([]);
      await page.goto("/");
      expect(await obscuredFocusStops(page)).toEqual([]);
    });
  }

  test("an embedded launch: the form, the frame, sign-in, consent, the episode and the app", async ({
    page,
  }) => {
    await page.goto("/?simulateEhrFrame=true&practitionerIds=practitioner-01");
    const sampleApp = page.getByRole("button", { name: "Launch the sample app" });
    await pressTo(page, sampleApp);
    const opened = page.context().waitForEvent("page");
    await page.keyboard.press("Enter");
    const frame = await opened;
    await expect(frame).toHaveTitle(/^Simulated EHR · /);
    await waitForHydration(frame);
    const app = frame.frameLocator('iframe[title="App: Sample app"]');
    await stepsByKeyboard(frame, app);
    await waitForHydration(app);
    await runQueryByKeyboard(frame, app);
  });

  test("a standalone launch that starts from the form", async ({ page }) => {
    await page.goto("/");
    const launchType = page.getByRole("combobox", { name: "Launch type" });
    await pressTo(page, launchType);
    await page.keyboard.press("Enter");
    const option = page.getByRole("option", { name: "Practitioner standalone launch" });
    for (let step = 0; step < 8; step += 1) {
      if (await option.evaluate((element) => element === document.activeElement)) break;
      await page.keyboard.press("ArrowDown");
    }
    await expect(option).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(launchType).toHaveText("Practitioner standalone launch");
    const sampleApp = page.getByRole("link", { name: "Launch the sample app" });
    await pressTo(page, sampleApp);
    await page.keyboard.press("Enter");
    await stepsByKeyboard(page, page);
    await waitForHydration(page);
    await runQueryByKeyboard(page, page);
  });
});
