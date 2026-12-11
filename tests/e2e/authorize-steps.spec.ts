// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { ehrIdSchema, episodeIdSchema } from "../../src/lib/launch/ids";
import { parseLaunchOptions } from "../../src/lib/launch/options";
import { fixedClock } from "../../src/server/clock";
import type { SealingKeys } from "../../src/server/keys/key-ring";
import { encodeLaunchValue, encodeOptionsCode } from "../../src/server/launch/codec";
import { arriveAtApp } from "../e2e-support/app-redirect";
import { e2eSealingKeys } from "../e2e-support/keys";
import { directStandaloneInput, REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";
import { EHR_1, EPISODE_1, ehrLaunchInput } from "../fixtures/launch-options";
import { STUB_EHR } from "../fixtures/stub-cdr";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const now = () => fixedClock(Math.floor(Date.now() / 1000));

async function sealing(): Promise<SealingKeys> {
  return e2eSealingKeys();
}

function options(input: Record<string, unknown>) {
  const parsed = parseLaunchOptions(input);
  if (!parsed.ok) throw new Error(parsed.error.description);
  return parsed.value;
}

async function simIssuer(baseURL: string, input: Record<string, unknown>): Promise<string> {
  const code = await encodeOptionsCode(await sealing(), options(input), now());
  if (!code.ok) throw new Error(code.error.description);
  return `${baseURL}/sim/${code.value}`;
}

async function authorizeUrl(issuer: string, extra: Record<string, string> = {}) {
  const query = new URLSearchParams({
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: "launch/patient openid patient/composition-*.rs",
    state: "e2e-state",
    aud: issuer,
    code_challenge: await s256(VERIFIER),
    code_challenge_method: "S256",
    ...extra,
  });
  return `${issuer}/auth/authorize?${query.toString()}`;
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

/** Checks what every page of the flow says about itself: a simulation, synthetic data, the footer. */
async function expectSandboxFrame(page: Page, step: string) {
  await expect(page.getByText(step, { exact: true })).toBeVisible();
  await expect(page.getByText("Simulated", { exact: true })).toBeVisible();
  await expect(
    page.getByText("SMART on openEHR launcher sandbox. No real data, no real accounts."),
  ).toBeVisible();
  const footer = page.getByRole("contentinfo");
  await expect(footer).toContainText("signed with sandbox keys");
  await expect(footer.getByRole("link", { name: "openEHR community forum" })).toBeVisible();
}

async function expectNoPageScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
}

async function failNext(page: Page, prefix: string) {
  const response = await page.request.post(
    `${STUB_CDR}/__control/fail-next?prefix=${encodeURIComponent(prefix)}`,
  );
  expect(response.status()).toBe(204);
}

/** Presses Tab until `target` has the focus, as a keyboard user would. */
async function tabTo(page: Page, target: ReturnType<Page["getByRole"]>) {
  for (let i = 0; i < 40; i += 1) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the control");
}

// playwright.config.ts picks the stub CDR port and stores it here for every worker.
const STUB_CDR = `http://127.0.0.1:${process.env["LAUNCHER_E2E_STUB_CDR_PORT"] ?? ""}`;

/** A second EHR the stub CDR holds: Teun Velsink, not modifiable. */
const EHR_TEUN = STUB_EHR.notModifiable;

/** Every step shown, two practitioners and two EHRs, so the EHR picker is needed. */
const everyStep = (extra: Record<string, unknown> = {}) => ({
  ...directStandaloneInput(),
  ehrIds: [EHR_1, EHR_TEUN],
  practitionerIds: ["practitioner-01", "practitioner-02"],
  skipLogin: false,
  skipConsent: false,
  ...extra,
});

test.describe("the simulated steps of the authorize flow", () => {
  // The stub CDR is shared, and one journey arms a one-time failure on it, so this file runs its
  // journeys in order in one worker.
  test.describe.configure({ mode: "default" });

  test("standalone: sign-in, consent and the EHR choice end with a code at the redirect URI", async ({
    page,
    baseURL,
  }) => {
    await page.goto(await authorizeUrl(await simIssuer(baseURL ?? "", everyStep())));

    await expect(page).toHaveTitle(/^Sign in \(simulated\)/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Sign in to the simulated EHR",
    );
    await expectSandboxFrame(page, "Step 1 of 3");
    await expect(
      page.getByText("This is a simulated sign-in; no password is asked."),
    ).toBeVisible();
    await expect(page.locator("input[type=password]")).toHaveCount(0);
    await expectNoAxeViolations(page);
    await page.getByRole("radio", { name: /Daan Leeuwerik/ }).check();
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Allow client my-app to use your data?",
    );
    await expectSandboxFrame(page, "Step 2 of 3");
    await expect(page.getByText("Daan Leeuwerik")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Read", exact: true })).toBeVisible();
    await expect(
      page.getByText(
        "Read and search compositions of any template in the EHR of the patient in context.",
      ),
    ).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Allow" }).click();

    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await expectSandboxFrame(page, "Step 3 of 3");
    await expect(page.getByRole("table", { name: "The EHRs this launch names" })).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("radio", { name: "Select Teun Velsink, EHR 7c3c2bae" }).check();
    const query = await arriveAtApp(page, () =>
      page.getByRole("button", { name: "Continue" }).click(),
    );
    expect(query.get("state")).toBe("e2e-state");
    expect(query.get("code")).toMatch(/^[\w-]+\.\.[\w-]+\.[\w-]+\.[\w-]+$/);
  });

  test("EHR launch: sign-in and consent end with a code; the context comes from launch", async ({
    page,
    baseURL,
  }) => {
    const launch = await encodeLaunchValue(
      await sealing(),
      options({ ...ehrLaunchInput(), skipLogin: false }),
      { ehrId: ehrIdSchema.parse(EHR_1), episodeId: episodeIdSchema.parse(EPISODE_1) },
      now(),
    );
    if (!launch.ok) throw new Error(launch.error.description);
    const issuer = baseURL ?? "";
    await page.goto(
      await authorizeUrl(issuer, {
        launch: launch.value,
        scope: "launch openid patient/composition-*.r",
      }),
    );
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Sign in to the simulated EHR",
    );
    await page.getByText("The authorization request").click();
    await expect(page.getByText("EHR launch", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Allow client my-app to use your data?",
    );
    await expect(page.getByText("Lotte Brandsma")).toBeVisible();
    const query = await arriveAtApp(page, () =>
      page.getByRole("button", { name: "Allow" }).click(),
    );
    expect(query.get("code")).not.toBeNull();
  });

  test("Deny sends access_denied with state to the app (RFC 6749 §4.1.2.1)", async ({
    page,
    baseURL,
  }) => {
    const issuer = await simIssuer(
      baseURL ?? "",
      everyStep({ skipLogin: true, practitionerIds: ["practitioner-01"] }),
    );
    await page.goto(await authorizeUrl(issuer));
    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    const query = await arriveAtApp(page, () => page.getByRole("button", { name: "Deny" }).click());
    expect(query.get("error")).toBe("access_denied");
    expect(query.get("state")).toBe("e2e-state");
    expect(query.get("code")).toBeNull();
  });

  test("skips sign-in and consent when the options skip them, leaving only the EHR choice", async ({
    page,
    baseURL,
  }) => {
    const issuer = await simIssuer(
      baseURL ?? "",
      everyStep({ skipLogin: true, skipConsent: true, practitionerIds: ["practitioner-01"] }),
    );
    await page.goto(await authorizeUrl(issuer));
    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await expect(page.getByText("Step 1 of 1", { exact: true })).toBeVisible();
  });

  test("works by keyboard alone and reflows at 320 CSS px (WCAG 2.2 SC 2.1.1, 1.4.10)", async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(await authorizeUrl(await simIssuer(baseURL ?? "", everyStep({ ehrIds: [] }))));
    await expectNoPageScroll(page);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("radio", { name: /Maren Okafor/ })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("radio", { name: /Daan Leeuwerik/ })).toBeChecked();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeFocused();
    await page.keyboard.press("Enter");

    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    await expectNoPageScroll(page);
    await tabTo(page, page.getByRole("button", { name: "Allow" }));
    await page.keyboard.press("Enter");

    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await expectNoPageScroll(page);
    await tabTo(page, page.getByRole("searchbox", { name: "Search EHRs" }));
    await page.keyboard.type("teun");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("searchbox", { name: "Search EHRs" })).toHaveValue("teun");
    await expect(page.getByText("Showing 1 of 1 matching EHRs")).toBeVisible();
    await expectNoPageScroll(page);
    await tabTo(page, page.getByRole("radio", { name: "Select Teun Velsink, EHR 7c3c2bae" }));
    await page.keyboard.press("Space");
    await tabTo(page, page.getByRole("button", { name: "Continue" }));
    const query = await arriveAtApp(page, () => page.keyboard.press("Enter"));
    expect(query.get("code")).not.toBeNull();
  });

  test("the EHR choice searches, filters, sorts and pages on the server, keeping the steps done", async ({
    page,
    baseURL,
  }) => {
    await page.goto(await authorizeUrl(await simIssuer(baseURL ?? "", everyStep({ ehrIds: [] }))));
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await expect(page.getByRole("table", { name: "EHRs of the configured CDR" })).toBeVisible();
    await expect(page.getByText("Found by AQL").first()).toBeVisible();

    await page.getByLabel("Status", { exact: true }).selectOption("not-queryable");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByRole("radio")).toHaveCount(1);
    await expect(page.getByRole("radio", { name: /Sanne Dijkhuis/ })).toBeVisible();
    await expect(page.getByText("Step 3 of 3", { exact: true })).toBeVisible();
    await expectNoAxeViolations(page);

    await page.getByRole("link", { name: "Clear filters" }).click();
    await page.getByRole("link", { name: "Sort by Age" }).click();
    await expect(page.getByRole("columnheader", { name: /Age/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    await page.getByRole("searchbox", { name: "Search EHRs" }).fill("nobody");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("No EHR matches “nobody”")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("link", { name: "Clear filters" }).first().click();

    await page.getByRole("radio", { name: /Lotte Brandsma/ }).check();
    const query = await arriveAtApp(page, () =>
      page.getByRole("button", { name: "Continue" }).click(),
    );
    expect(query.get("code")).not.toBeNull();
  });

  test("the EHR choice filters by vital status, badges a deceased patient and still launches it", async ({
    page,
    baseURL,
  }) => {
    await page.goto(await authorizeUrl(await simIssuer(baseURL ?? "", everyStep({ ehrIds: [] }))));
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await page.getByLabel("Vital status").selectOption("deceased");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByRole("radio")).toHaveCount(2);
    const infant = page.getByRole("row").filter({ hasText: "Sanne Kuipers" });
    await expect(infant.getByRole("listitem")).toHaveText(["Deceased"]);
    await expect(infant).toContainText("Died aged 2 months");
    await expect(page.getByLabel("Vital status")).toHaveValue("deceased");
    await expectNoAxeViolations(page);

    await page.getByRole("radio", { name: /Sanne Kuipers/ }).check();
    const query = await arriveAtApp(page, () =>
      page.getByRole("button", { name: "Continue" }).click(),
    );
    expect(query.get("code")).not.toBeNull();
  });

  test("the EHR choice shows a newborn and a very long name, and reflows at 320 CSS px", async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(await authorizeUrl(await simIssuer(baseURL ?? "", everyStep({ ehrIds: [] }))));
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("button", { name: "Allow" }).click();
    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await expect(page.getByRole("row").filter({ hasText: "No given name" })).toContainText(
      "9 days",
    );
    await expect(
      page.getByRole("radio", {
        name: "Select Łukasz Wilhelmus Cornelis Theodorus Dvořák van Oldenbarnevelt-Rijnsburger tot Westerveld en Zuylenstein, EHR 82f031e7",
      }),
    ).toBeVisible();
    await expectNoPageScroll(page);
    await expectNoAxeViolations(page);
  });

  test("shows a refused ehr_id at its field, and passes the axe scan", async ({
    page,
    baseURL,
  }) => {
    const issuer = await simIssuer(
      baseURL ?? "",
      everyStep({
        ehrIds: [],
        skipLogin: true,
        skipConsent: true,
        practitionerIds: ["practitioner-01"],
      }),
    );
    await page.goto(await authorizeUrl(issuer));
    await page.getByText("Add an EHR by its ehr_id").click();
    await page.getByLabel("ehr_id", { exact: true }).fill("not-a-uuid");
    await page.getByRole("button", { name: "Use this ehr_id" }).click();
    const field = page.getByLabel("ehr_id", { exact: true });
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveValue("not-a-uuid");
    await expect(page.getByText("not-a-uuid is not an ehr_id")).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("shows a failed EHR read as an error, and Try again recovers", async ({ page, baseURL }) => {
    const issuer = await simIssuer(
      baseURL ?? "",
      everyStep({ skipLogin: true, skipConsent: true, practitionerIds: ["practitioner-01"] }),
    );
    await failNext(page, `/ehr/${EHR_1}`);
    await page.goto(await authorizeUrl(issuer));
    const alert = page.getByRole("alert").filter({ hasText: "The EHR list could not be read" });
    await expect(alert).toContainText("answered 500");
    await expectNoAxeViolations(page);
    await page.getByRole("link", { name: "Try again" }).click();
    await expect(page.getByRole("radio", { name: /Lotte Brandsma/ })).toBeVisible();
  });

  test("prompt=none answers with a code once the session holds the sign-in and the consent", async ({
    page,
    baseURL,
  }) => {
    const issuer = await simIssuer(baseURL ?? "", everyStep({ ehrIds: [EHR_1] }));
    const before = await arriveAtApp(page, async () =>
      page.goto(await authorizeUrl(issuer, { prompt: "none" })),
    );
    expect(before.get("error")).toBe("login_required");

    await page.goto(await authorizeUrl(issuer));
    await page.getByRole("button", { name: "Sign in" }).click();
    await arriveAtApp(page, () => page.getByRole("button", { name: "Allow" }).click());

    const query = await arriveAtApp(page, async () =>
      page.goto(await authorizeUrl(issuer, { prompt: "none", state: "silent" })),
    );
    expect(query.get("error")).toBeNull();
    expect(query.get("state")).toBe("silent");
    expect(query.get("code")).not.toBeNull();
  });

  test("the episode choice lists the EHR's episodes and passes the axe scan", async ({
    page,
    baseURL,
  }) => {
    const issuer = await simIssuer(
      baseURL ?? "",
      everyStep({
        ehrIds: [EHR_1],
        practitionerIds: ["practitioner-01"],
        skipLogin: true,
        skipConsent: true,
      }),
    );
    await page.goto(
      await authorizeUrl(issuer, {
        scope: "launch/patient launch/episode patient/composition-*.rs",
      }),
    );
    await expect(page).toHaveTitle(/^Choose an episode \(simulated\)/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Choose the episode for Lotte Brandsma",
    );
    await expectSandboxFrame(page, "Step 1 of 1");
    await expect(page.getByRole("radio").first()).toHaveAccessibleName(/No episode/);
    await expectNoAxeViolations(page);
    await page.getByText("Type an episode path").click();
    await page.getByLabel("episodeId", { exact: true }).fill("episodes/episode-9");
    await page.getByRole("button", { name: "Use this episode" }).click();
    await expect(page.getByText("has no folder at the path episodes/episode-9")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("radio", { name: /Cardiology outpatient episode/ }).check();
    const query = await arriveAtApp(page, () =>
      page.getByRole("button", { name: "Continue" }).click(),
    );
    expect(query.get("code")).not.toBeNull();
  });

  test("with no EHR in context, consent withholds launch/episode and no episode picker follows", async ({
    page,
    baseURL,
  }) => {
    const issuer = await simIssuer(
      baseURL ?? "",
      everyStep({
        skipLogin: true,
        practitionerIds: ["practitioner-01"],
        ehrIds: [EHR_1],
        episodeId: EPISODE_1,
      }),
    );
    await page.goto(
      await authorizeUrl(issuer, { scope: "openid launch/episode user/composition-*.rs" }),
    );
    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    await expect(page.getByRole("heading", { name: "Not granted" })).toBeVisible();
    await expect(page.getByText(/launch\/episode: the launch has no EHR in context/)).toBeVisible();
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
    expect(body.scope).toBe("openid user/composition-*.rs");
    expect(body).not.toHaveProperty("ehrId");
    expect(body).not.toHaveProperty("episodeId");
  });
});
