// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { ehrIdSchema, episodeIdSchema } from "../../src/lib/launch/ids";
import { parseLaunchOptions } from "../../src/lib/launch/options";
import { fixedClock } from "../../src/server/clock";
import type { SealingKeys } from "../../src/server/keys/key-ring";
import { importSealingKey } from "../../src/server/keys/sealing-key";
import { encodeLaunchValue, encodeOptionsCode } from "../../src/server/launch/codec";
import { directStandaloneInput, REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";
import { EHR_1, EHR_2, EPISODE_1, ehrLaunchInput } from "../fixtures/launch-options";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const now = () => fixedClock(Math.floor(Date.now() / 1000));

async function sealing(): Promise<SealingKeys> {
  return { current: await importSealingKey(await readFile(".e2e-keys/seal-key", "utf8"), "e2e") };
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

/**
 * Runs `act` and returns the query the app receives at its redirect URI. The app's host does not
 * resolve, so the journey reads the request the browser makes instead of a page.
 */
async function arriveAtApp(page: Page, act: () => Promise<unknown>): Promise<URLSearchParams> {
  const toApp = (r: { url(): string }) => r.url().startsWith(`${REDIRECT_URI}?`);
  const [request] = await Promise.all([
    page.waitForEvent("requestfailed", toApp),
    act().catch((error: unknown) => {
      // NOTE: a navigation to the unresolvable app host fails after the request is made.
      if (!(error instanceof Error && error.message.includes("ERR_NAME_NOT_RESOLVED"))) throw error;
    }),
  ]);
  await page.waitForURL((url) => url.protocol === "chrome-error:");
  return new URL(request.url()).searchParams;
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

/** Every step shown, two practitioners and two EHRs, so the EHR picker is needed. */
const everyStep = (extra: Record<string, unknown> = {}) => ({
  ...directStandaloneInput(),
  ehrIds: [EHR_1, EHR_2],
  practitionerIds: ["practitioner-01", "practitioner-02"],
  skipLogin: false,
  skipConsent: false,
  ...extra,
});

test.describe("the simulated steps of the authorize flow", () => {
  test("standalone: sign-in, consent and the EHR picker end with a code at the redirect URI", async ({
    page,
    baseURL,
  }) => {
    await page.goto(await authorizeUrl(await simIssuer(baseURL ?? "", everyStep())));

    await expect(page).toHaveTitle(/^Sign in \(simulated\)/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Sign in to the simulated EHR",
    );
    await expect(page.getByText("A simulation in a test sandbox")).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByLabel("Practitioner").selectOption("practitioner-02");
    await page.getByLabel("Password (optional)").fill("anything");
    await page.getByRole("button", { name: "Sign in" }).click();

    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    await expect(page.getByText("You are signed in as practitioner-02")).toBeVisible();
    await expect(
      page.getByText(
        "Read and search compositions of any template in the EHR of the patient in context.",
      ),
    ).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Allow" }).click();

    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await expectNoAxeViolations(page);
    await page.getByLabel("EHR").selectOption(EHR_2);
    const query = await arriveAtApp(page, () =>
      page.getByRole("button", { name: "Use this EHR" }).click(),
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
    await expect(page.getByText("EHR launch", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Allow the app to access the EHR?",
    );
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

  test("skips sign-in and consent when the options skip them, leaving only the picker", async ({
    page,
    baseURL,
  }) => {
    const issuer = await simIssuer(
      baseURL ?? "",
      everyStep({ skipLogin: true, skipConsent: true, practitionerIds: ["practitioner-01"] }),
    );
    await page.goto(await authorizeUrl(issuer));
    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await expect(page.getByRole("navigation", { name: "Simulated steps" })).toHaveText(
      /1\. Choose an EHR \(now\)/,
    );
  });

  test("works by keyboard alone and reflows at 320 CSS px (WCAG 2.2 SC 2.1.1, 1.4.10)", async ({
    page,
    baseURL,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(await authorizeUrl(await simIssuer(baseURL ?? "", everyStep())));
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(320);
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await page.getByLabel("Practitioner").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Password (optional)")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveTitle(/^Consent \(simulated\)/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await page.getByRole("button", { name: "Allow" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveTitle(/^Choose an EHR \(simulated\)/);
    await page.getByLabel("EHR").focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Use this EHR" })).toBeFocused();
    const query = await arriveAtApp(page, () => page.keyboard.press("Enter"));
    expect(query.get("code")).not.toBeNull();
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

  test("shows a refused sign-in in text next to its field, and passes the axe scan", async ({
    page,
    baseURL,
  }) => {
    const issuer = await simIssuer(baseURL ?? "", everyStep({ practitionerIds: [] }));
    await page.goto(await authorizeUrl(issuer));
    await page.getByLabel("Practitioner").fill("Not An Id");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByLabel("Practitioner")).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByLabel("Practitioner")).toHaveValue("Not An Id");
    await expect(page.getByText("Enter a practitioner id of a to z")).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("the episode picker takes a typed episode for the EHR in context and passes the axe scan", async ({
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
    await expect(page.getByText(`folder of the directory of EHR ${EHR_1}`)).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByLabel("Episode").fill(EPISODE_1);
    const query = await arriveAtApp(page, () =>
      page.getByRole("button", { name: "Use this episode" }).click(),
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
