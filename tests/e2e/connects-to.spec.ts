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

test.describe("what your app connects to", () => {
  test("names the simulated authorization server, the proxy and the configured CDR, each URL copyable", async ({
    page,
    baseURL,
  }) => {
    const origin = baseURL ?? "";
    await page.goto("/");
    const region = strip(page);
    await expect(region).toContainText("Sign-in and consent simulated by this launcher");
    await expect(region).toContainText("synthetic demo data in a real openEHR CDR");
    const terms = region.getByRole("term");
    await expect(terms).toHaveText(["Issuer", "Discovery", "openEHR API", "CDR"]);
    await expect(region.getByRole("definition").nth(0)).toContainText(origin);
    await expect(region.getByRole("definition").nth(1)).toContainText(
      `${origin}/.well-known/smart-configuration`,
    );
    await expect(region.getByRole("definition").nth(2)).toContainText(`${origin}/openehr/rest/v1`);
    // The stub CDR answers OPTIONS / with solution "stub" and no solution_version, which the strip
    // says rather than leaving the version blank.
    await expect(region.getByRole("definition").nth(3)).toHaveText(
      "stub (version not reported; ITS-REST 1.1.0; configured for this launcher)",
    );
    await expectNoAxeViolations(page);

    // The base URL the strip shows is the one discovery hands the app.
    const discovery = (await (
      await page.request.get("/.well-known/smart-configuration")
    ).json()) as { services?: Record<string, { baseUrl?: string }> };
    expect(discovery.services?.["org.openehr.rest"]?.baseUrl).toBe(`${origin}/openehr/rest/v1`);

    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await region.getByRole("button", { name: "Copy the openEHR API base URL" }).click();
    await expect(page.getByText("openEHR API base URL copied")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      `${origin}/openehr/rest/v1`,
    );
    await expect(region.getByRole("button", { name: "Copy the launcher's issuer" })).toBeVisible();
    await expect(region.getByRole("button", { name: "Copy the discovery URL" })).toBeVisible();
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
    "says the CDR did not answer OPTIONS, never a guess, and Try again recovers",
    async ({ page, cdr }) => {
      cdr.answerNext(
        "/",
        { status: 503, body: JSON.stringify({ status: 503, title: "Unavailable" }) },
        "OPTIONS",
      );
      await page.goto("/");
      const cdrValue = strip(page).getByRole("definition").nth(3);
      await expect(cdrValue).toContainText(
        "The CDR did not answer OPTIONS: The configured CDR answered 503 to OPTIONS /",
      );
      await expect(cdrValue).not.toContainText("stub (");
      await expectNoAxeViolations(page);
      await cdrValue.getByRole("button", { name: "Try again" }).click();
      await expect(cdrValue).toHaveText(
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
    await expect(strip(page).getByRole("definition").nth(3)).toContainText(
      "The CDR's answer to OPTIONS does not parse: The configured CDR answered OPTIONS / with JSON that is not the ITS-REST Options object: solution is missing.",
    );
  });
});
