// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../e2e-support/hydration";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

/** Reads a theme token as the computed colour an element painted with it gets. */
async function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, token);
}

/** Returns the levels of the headings of the page, in document order. */
async function headingLevels(page: Page): Promise<number[]> {
  return page
    .locator("h1, h2, h3, h4, h5, h6")
    .evaluateAll((headings) =>
      headings
        .filter((heading) => heading.getClientRects().length > 0)
        .map((heading) => Number(heading.tagName.slice(1))),
    );
}

function expectLevelsInOrder(levels: number[]) {
  expect(levels[0]).toBe(1);
  for (let index = 1; index < levels.length; index += 1) {
    expect(levels[index] ?? 0).toBeLessThanOrEqual((levels[index - 1] ?? 0) + 1);
  }
}

/** Presses Tab until `target` has the focus, as a keyboard user would. */
async function tabTo(page: Page, target: Locator, limit = 60) {
  for (let step = 0; step < limit; step += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

/** Returns the colours a focused control's box shadow paints, so the ring's colour shows. */
async function ringColours(locator: Locator): Promise<string[]> {
  const shadow = await locator.evaluate((element) => getComputedStyle(element).boxShadow);
  return shadow.match(/rgba?\([^)]*\)/g) ?? [];
}

test.describe("the visual pass (#193)", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`step headings are h2s in the primary colour, in order, in ${scheme} mode`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      const primary = await tokenColour(page, "--primary");
      const steps = ["1 Your app", "2 Patient and user", "3 Simulation", "4 Launch"];
      const tops: number[] = [];
      for (const name of steps) {
        const heading = page.getByRole("heading", { level: 2, name, exact: true });
        await expect(heading).toBeVisible();
        await expect(heading).toHaveCSS("color", primary);
        tops.push((await heading.boundingBox())?.y ?? Number.NaN);
      }
      // The steps read top to bottom in their order.
      expect(tops).toEqual([...tops].sort((a, b) => a - b));
      // The field labels stay labels.
      await expect(page.getByRole("combobox", { name: "Launch type" })).toBeVisible();
      await expect(page.getByRole("group", { name: "3 Simulation" })).toBeVisible();
      expectLevelsInOrder(await headingLevels(page));
      await expectNoAxeViolations(page);

      // The registration opens in place in step 1 and adds no heading of its own.
      await page.getByRole("radio", { name: "Registered client" }).click();
      await expect(page.getByRole("textbox", { name: "Client id" })).toBeVisible();
      // "What your app connects to" is the one h2 above the steps (U1).
      await expect(page.getByRole("heading", { level: 2 })).toHaveCount(steps.length + 1);
      expectLevelsInOrder(await headingLevels(page));
      await expectNoAxeViolations(page);
    });
  }

  test("focus rings use the full focus token on every control type, by keyboard", async ({
    page,
  }) => {
    await page.goto("/?launchType=standalone");
    const ring = await tokenColour(page, "--ring");
    const controls = [
      page.getByRole("combobox", { name: "Launch type" }),
      page.getByRole("button", { name: "Browse EHRs" }),
      page.getByRole("switch", { name: "Skip the consent screen" }),
      page.getByRole("button", { name: "More options" }),
    ];
    await page.getByRole("heading", { level: 1 }).click();
    for (const control of controls) {
      await tabTo(page, control);
      await expect.poll(() => ringColours(control)).toContain(ring);
    }
    await page.getByRole("heading", { level: 1 }).click();
    const registered = page.getByRole("radio", { name: "Registered client" });
    await registered.click();
    const textControls = [
      page.getByRole("textbox", { name: "Client id" }),
      page.getByRole("textbox", { name: "Allowed scopes" }),
    ];
    for (const control of textControls) {
      await tabTo(page, control);
      await expect.poll(() => ringColours(control)).toContain(ring);
    }
    const radio = page.getByRole("radio", { name: "Confidential with a client secret" });
    await radio.focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");
    const focused = page.locator(":focus-visible");
    await expect.poll(() => ringColours(focused)).toContain(ring);
    await expectNoAxeViolations(page);
  });

  test("the sample app uses the launcher's page width", async ({ page }) => {
    await page.setViewportSize({ width: 2560, height: 1200 });
    await page.goto("/");
    const launcher = await page.getByRole("heading", { level: 1 }).boundingBox();
    await page.goto("/sample-app/launch");
    const sample = await page.getByRole("heading", { level: 1 }).boundingBox();
    const main = await page.getByRole("main").boundingBox();
    expect(launcher).not.toBeNull();
    expect(sample?.x).toBe(launcher?.x);
    expect(main?.width ?? 0).toBeGreaterThan(1599);
    await expectNoAxeViolations(page);
  });

  test("the launch URL's help line and the status line say different things", async ({ page }) => {
    await page.goto("/");
    const field = page.getByRole("textbox", { name: "Your app's launch URL" });
    const help = "An absolute https URL, or an http URL on a loopback address.";
    await expect(field).toHaveAccessibleDescription(new RegExp(`^${help}`));
    const status = page.getByRole("region", { name: "Launch" }).getByRole("status");
    await expect(status).toHaveText(
      "Launch needs your app’s launch URL. Practitioner EHR launch, open client.",
    );
    await expect(status).not.toContainText("loopback");
    await expect(status).not.toContainText("sample app");
    await field.fill("https://app.example.test/launch");
    await expect(status).toHaveText("Ready. Practitioner EHR launch, open client.");
    await expectNoAxeViolations(page);
  });
});
