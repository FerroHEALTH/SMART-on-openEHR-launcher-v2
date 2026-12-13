// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Locator, Page } from "@playwright/test";
import { fixedClock } from "../../src/server/clock";
import { decodeOptionsCode } from "../../src/server/launch/codec";
import { expectNoAxeViolations, pressTo, textSpacingProblems } from "../e2e-support/a11y";
import { useOwnClientAddress } from "../e2e-support/client-address";
import { expect, test, waitForHydration } from "../e2e-support/hydration";
import { e2eSealingKeys } from "../e2e-support/keys";
import { test as ownCdrTest } from "../e2e-support/own-cdr";
import { authorizeUrl, everyStep, simIssuer } from "../e2e-support/sim-launch";
import { STUB_HOST } from "../fixtures/https-stub";
import { EHR_1 } from "../fixtures/launch-options";
import { REMOTE_CDR_PASSWORD, REMOTE_CDR_USERNAME } from "../fixtures/stub-cdr";

// The accessibility pass of every launcher page but the sample app (#29).
const SIMULATED_ERROR = "authorize-invalid-scope";
const SIMULATED_ERROR_LABEL = "Simulated error: Authorize: invalid_scope";
const REMOTE_BASE = `https://${STUB_HOST}:${process.env["LAUNCHER_E2E_REMOTE_CDR_PORT"] ?? ""}/rest/openehr/v1`;

/** Makes every server function fail, then changes the launch type so the page's loader reruns. */
async function breakTheLoader(page: Page) {
  await page.goto("/");
  await page.route("**/_serverFn/**", (route) => route.fulfill({ status: 500, body: "" }));
  await page.getByRole("combobox", { name: "Launch type" }).click();
  await page.getByRole("option", { name: "Practitioner standalone launch" }).click();
  // The client retries a failed read before the route gives up.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page could not load", {
    timeout: 30_000,
  });
}

/** Opens the simulated EHR frame from the form, with a simulated error chosen. */
async function frameWithSimulatedError(page: Page): Promise<Page> {
  await page.goto(`/?simulateEhrFrame=true&simulatedError=${SIMULATED_ERROR}`);
  const opened = page.context().waitForEvent("page");
  await page.getByRole("button", { name: "Launch the sample app" }).click();
  const frame = await opened;
  await expect(frame).toHaveTitle(/^Simulated EHR · /);
  await waitForHydration(frame);
  return frame;
}

/** Opens the issuer the sample app link carries and returns its CDR kind and its EHRs. */
async function linkedCdr(link: Locator) {
  const href = (await link.getAttribute("href")) ?? "";
  const iss = new URL(href, "http://localhost").searchParams.get("iss") ?? "";
  const code = iss.split("/sim/")[1] ?? "";
  const options = await decodeOptionsCode(
    await e2eSealingKeys(),
    code,
    fixedClock(Math.floor(Date.now() / 1000)),
  );
  if (!options.ok) throw new Error(options.error.description);
  const opened = options.value;
  return { cdr: opened.cdr.kind, ehrIds: "ehrIds" in opened ? opened.ehrIds : undefined };
}

/** Walks a standalone launch with every step shown to the step named by its title. */
async function stepPage(page: Page, baseURL: string, until: "consent" | "ehr") {
  await page.goto(await authorizeUrl(await simIssuer(baseURL, everyStep())));
  await page.getByRole("button", { name: "Sign in" }).click();
  if (until === "ehr") await page.getByRole("button", { name: "Allow" }).click();
}

test.describe("the accessibility pass: titles of the pages that stand in for others (WCAG 2.2 SC 2.4.2)", () => {
  test("the not-found page has its own title", async ({ page }) => {
    await page.goto("/no-such-page");
    await expect(page).toHaveTitle("Page not found · SMART on openEHR launcher");
  });

  test("the error page has its own title and heading, says what to do and passes the axe scan", async ({
    page,
  }) => {
    await breakTheLoader(page);
    await expect(page).toHaveTitle("This page could not load · SMART on openEHR launcher");
    await expect(page.getByRole("alert")).toContainText("If Try again fails as well");
    await expectNoAxeViolations(page);
    await page.unroute("**/_serverFn/**");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("SMART on openEHR launcher");
  });
});

test.describe("the accessibility pass: axe journeys (WCAG 2.2 A and AA)", () => {
  test("the sign-in step as a select, when the launch offers more users than radio buttons", async ({
    page,
    baseURL,
  }) => {
    // A patient launch naming no EHR offers every patient of the fixture.
    const issuer = await simIssuer(
      baseURL ?? "",
      everyStep({ userType: "patient", ehrIds: [], practitionerIds: [] }),
    );
    await page.goto(await authorizeUrl(issuer));
    await expect(page.getByRole("combobox", { name: "Patient" })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("the sign-in step as a typed id, when nothing names a user", async ({
    page,
    baseURL,
  }, info) => {
    // The CDR check is limited per client address, which every journey beside this one shares.
    await useOwnClientAddress(page, info);
    // A CDR the developer names comes with no fixture patients, so the patient types the ehr_id.
    // A CDR with a credential needs a registered client (RFC 9700 §4.1.3).
    const search = new URLSearchParams({
      launchType: "standalone",
      userType: "patient",
      clientMode: "registered",
      clientType: "public",
      clientId: "sample-app",
      redirectUris: `${baseURL ?? ""}/sample-app/callback`,
      scope: "launch/patient openid patient/composition-*.r",
    });
    await page.goto(`/?${search.toString()}`);
    const sampleApp = page.getByRole("link", { name: "Launch the sample app" });
    await page.getByRole("button", { name: "More options" }).click();
    await page.getByLabel("CDR base URL").fill(REMOTE_BASE);
    await page.getByRole("radio", { name: "Basic: user and password" }).check();
    await page.getByLabel("CDR user").fill(REMOTE_CDR_USERNAME);
    await page.getByLabel("CDR password").fill(REMOTE_CDR_PASSWORD);
    await page.getByRole("button", { name: "Check the CDR" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "The CDR passed the check" }),
    ).toBeVisible();
    // With no EHR picked, the launch names no patient.
    const picked = page.getByRole("list", { name: "Picked EHRs" }).getByRole("button");
    while ((await picked.count()) > 0) await picked.first().click();
    // The form settles after a pause, and the link then carries the checked CDR's issuer. Every
    // edit seals a fresh issuer, so a changed link alone does not say the check has reached it.
    await expect.poll(() => linkedCdr(sampleApp)).toEqual({ cdr: "remote", ehrIds: [] });
    await sampleApp.click();
    // The sign-in page renders on the server after the checked CDR's issuer resolves, which
    // can take longer than the 5 s default while the whole suite runs in parallel.
    await expect(page).toHaveTitle(/^Sign in \(simulated\)/, { timeout: 15_000 });
    const field = page.getByRole("textbox", { name: "Patient" });
    await expect(field).toHaveAccessibleDescription(/type the ehr_id to sign in as/);
    await expectNoAxeViolations(page);
  });

  test("a step page with the Nothing was changed notice", async ({ page, baseURL }) => {
    await stepPage(page, baseURL ?? "", "consent");
    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    // A decision the form does not offer is refused with the notice, as a tampered post would be.
    await page.getByRole("button", { name: "Allow" }).evaluate((button) => {
      button.setAttribute("value", "maybe");
    });
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page.getByText("Nothing was changed")).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("the EHR step with the alert that the list shows every EHR", async ({ page, baseURL }) => {
    await page.goto(await authorizeUrl(await simIssuer(baseURL ?? "", everyStep({ ehrIds: [] }))));
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    await page.getByRole("button", { name: "Apply" }).click();
    const url = new URL(page.url());
    url.searchParams.set("ehr_sex", "x");
    await page.goto(url.toString());
    await expect(page.getByText("The list shows every EHR")).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("the simulated EHR with a simulated error badge", async ({ page }) => {
    const frame = await frameWithSimulatedError(page);
    await expect(frame.getByText(SIMULATED_ERROR_LABEL)).toBeVisible();
    await expectNoAxeViolations(frame);
  });

  test("the launch form with the practitioner list open", async ({ page }) => {
    await page.goto("/?launchType=standalone");
    const trigger = page.getByRole("combobox", { name: "Practitioners", exact: true });
    await trigger.click();
    const list = page.getByRole("listbox", { name: "Practitioners" });
    await expect(list).toBeVisible();
    await expect(list).toHaveAttribute("aria-multiselectable", "true");
    await page.getByRole("option", { name: /Maren Okafor/ }).click();
    await expect(page.getByRole("option", { name: /Maren Okafor/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expectNoAxeViolations(page);
  });

  test("removing a picked EHR hands the focus on, never to the page (WCAG 2.2 SC 2.4.3)", async ({
    page,
  }) => {
    await page.goto(`/?launchType=standalone&ehrIds=${EHR_1}`);
    const remove = page.getByRole("button", { name: "Remove Lotte Brandsma" });
    await pressTo(page, remove);
    await page.keyboard.press("Enter");
    await expect(remove).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Browse EHRs" })).toBeFocused();
  });

  ownCdrTest("the episode step when the CDR fails", async ({ page, baseURL, cdr }) => {
    const issuer = await simIssuer(
      baseURL ?? "",
      everyStep({
        ehrIds: [EHR_1],
        practitionerIds: ["practitioner-01"],
        skipLogin: true,
        skipConsent: true,
      }),
    );
    cdr.failNext(`/ehr/${EHR_1}/directory`);
    await page.goto(
      await authorizeUrl(issuer, {
        scope: "launch/patient launch/episode patient/composition-*.rs",
      }),
    );
    await expect(page).toHaveTitle(/^Choose an episode \(simulated\)/);
    await expect(page.getByRole("alert")).toContainText("answered 500");
    await expectNoAxeViolations(page);
  });
});

test.describe("the accessibility pass: text spacing (WCAG 2.2 SC 1.4.12)", () => {
  // The protocol pages allow no inline style, so the scan's own style element needs a bypass.
  test.use({ bypassCSP: true });

  const pages: Record<string, (page: Page, baseURL: string) => Promise<void>> = {
    "the EHR launch form with a simulated error": async (page) => {
      await page.goto(`/?simulatedError=${SIMULATED_ERROR}`);
      await expect(page.getByText(SIMULATED_ERROR_LABEL)).toBeVisible();
    },
    "the standalone launch form": async (page) => {
      await page.goto("/?launchType=standalone");
    },
    "a registered client": async (page) => {
      await page.goto("/?clientMode=registered");
    },
    "the sign-in step": async (page, baseURL) => {
      await page.goto(await authorizeUrl(await simIssuer(baseURL, everyStep())));
    },
    "the consent step": (page, baseURL) => stepPage(page, baseURL, "consent"),
    "the EHR step": (page, baseURL) => stepPage(page, baseURL, "ehr"),
    "the episode step": async (page, baseURL) => {
      const issuer = await simIssuer(
        baseURL,
        everyStep({ ehrIds: [EHR_1], skipLogin: true, practitionerIds: ["practitioner-01"] }),
      );
      await page.goto(
        await authorizeUrl(issuer, {
          scope: "launch/patient launch/episode patient/composition-*.rs",
        }),
      );
      await page.getByRole("button", { name: "Allow" }).click();
    },
    "the not-found page": async (page) => {
      await page.goto("/no-such-page");
    },
    "the error page": breakTheLoader,
  };

  for (const [name, open] of Object.entries(pages)) {
    for (const width of [320, 1280]) {
      test(`${name} keeps all its text at ${width} px`, async ({ page, baseURL }) => {
        await page.setViewportSize({ width, height: 900 });
        await open(page, baseURL ?? "");
        expect(await textSpacingProblems(page)).toEqual([]);
      });
    }
  }

  test("the simulated EHR keeps all its text", async ({ page }) => {
    const frame = await frameWithSimulatedError(page);
    expect(await textSpacingProblems(frame)).toEqual([]);
  });
});
