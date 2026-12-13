// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Page } from "@playwright/test";
import { expectNoAxeViolations } from "../e2e-support/a11y";
import { expect, test } from "../e2e-support/hydration";
import { test as ownCdrTest } from "../e2e-support/own-cdr";

// NOTE: docs/architecture.md section 3.13, U1 and U2 (no specification governs the layout: our own
// design); the CDR is named from its ITS-REST `OPTIONS /` answer (System API, options).

const STRIP = "What your app connects to";

function strip(page: Page) {
  return page.getByRole("region", { name: STRIP });
}

function cdrValue(page: Page) {
  return strip(page).getByRole("definition").nth(2);
}

test.describe("what your app connects to", () => {
  test("says what is simulated and what is real and names the configured CDR, with no URL", async ({
    page,
    baseURL,
  }) => {
    await page.goto("/");
    const region = strip(page);
    await expect(region.getByRole("term")).toHaveText(["Sign-in and consent", "Data", "CDR"]);
    await expect(region.getByRole("definition")).toHaveText([
      "simulated by this launcher",
      "synthetic demo data in a real openEHR CDR, through the launcher’s proxy",
      // The stub CDR answers OPTIONS / with solution "stub" and no solution_version, which the
      // strip says rather than leaving the version blank.
      "stub (version not reported; ITS-REST 1.1.0; configured for this launcher)",
    ]);
    // Every URL the app uses is in step 4, for the launch chosen there (#289).
    await expect(region).not.toContainText(baseURL ?? "http");
    await expect(region.getByRole("button", { name: /^Copy the / })).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("leaves step 1 in view on first load and takes at most a third of a 1280 by 800 viewport", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    const box = await strip(page).boundingBox();
    expect(box?.height ?? Number.POSITIVE_INFINITY).toBeLessThanOrEqual(800 / 3);
    await expect(page.getByRole("heading", { level: 2, name: /Your app/ })).toBeInViewport();
  });

  test("shows the strip on first load at 320 px without horizontal scrolling (WCAG 1.4.10)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    await expect(strip(page).getByRole("heading", { name: STRIP })).toBeInViewport();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    await expectNoAxeViolations(page);
  });
});

ownCdrTest.describe("what your app connects to, when the CDR fails", () => {
  ownCdrTest(
    "says the launcher could not read the CDR's name, never a guess, and Try again recovers",
    async ({ page, cdr }) => {
      cdr.answerNext(
        "/",
        { status: 503, body: JSON.stringify({ status: 503, title: "Unavailable" }) },
        "OPTIONS",
      );
      await page.goto("/");
      await expect(cdrValue(page)).toContainText(
        "The launcher could not read the CDR's name: The configured CDR answered 503 to OPTIONS /",
      );
      await expect(cdrValue(page)).not.toContainText("did not answer");
      await expect(cdrValue(page)).not.toContainText("stub (");
      await expectNoAxeViolations(page);
      await cdrValue(page).getByRole("button", { name: "Try again" }).click();
      await expect(cdrValue(page)).toHaveText(
        "stub (version not reported; ITS-REST 1.1.0; configured for this launcher)",
      );
    },
  );

  ownCdrTest("says the CDR's answer does not parse, naming the member", async ({ page, cdr }) => {
    cdr.answerNext(
      "/",
      { status: 200, body: JSON.stringify({ restapi_specs_version: "1.1.0" }) },
      "OPTIONS",
    );
    await page.goto("/");
    await expect(cdrValue(page)).toContainText(
      "The launcher could not read the CDR's name: The configured CDR answered OPTIONS / with JSON that is not the ITS-REST Options object: solution is missing.",
    );
  });
});
