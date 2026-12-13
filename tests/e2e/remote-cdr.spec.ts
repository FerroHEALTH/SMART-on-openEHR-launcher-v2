// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { chooseEpisode } from "../e2e-support/episode";
import { expect, test, waitForHydration } from "../e2e-support/hydration";
import { e2eRunDirs } from "../e2e-support/run-dirs";
import { openSamplePage } from "../e2e-support/sample-app";
import { STUB_HOST } from "../fixtures/https-stub";
import { REMOTE_CDR_PASSWORD, REMOTE_CDR_USERNAME, STUB_EHR } from "../fixtures/stub-cdr";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
// playwright.config.ts starts the https stub on this port and the launcher with
// REMOTE_CDR_MODE=session and a network that resolves the stub host to loopback.
const REMOTE_BASE = `https://${STUB_HOST}:${process.env["LAUNCHER_E2E_REMOTE_CDR_PORT"] ?? ""}/rest/openehr/v1`;

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function openCdrSection(page: Page, search = "launchType=standalone") {
  await page.goto(`/?${search}`);
  await page.getByRole("button", { name: "More options" }).click();
  await expect(page.getByLabel("CDR base URL")).toBeVisible();
}

async function checkWithBasicLogin(page: Page) {
  await page.getByLabel("CDR base URL").fill(REMOTE_BASE);
  await page.getByRole("radio", { name: "Basic: user and password" }).check();
  await page.getByLabel("CDR user").fill(REMOTE_CDR_USERNAME);
  await page.getByLabel("CDR password").fill(REMOTE_CDR_PASSWORD);
  await page.getByRole("button", { name: "Check the CDR" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "The CDR passed the check" }),
  ).toBeVisible();
}

test.describe("a CDR the developer names (docs/architecture.md 3.12)", () => {
  test("checks the CDR with a Basic login, shows the report and reads its EHRs, with no credential in the page URL", async ({
    page,
  }) => {
    await openCdrSection(page);
    await page.getByLabel("CDR base URL").fill(REMOTE_BASE);
    await page.getByRole("radio", { name: "Basic: user and password" }).check();
    await page.getByLabel("CDR user").fill(REMOTE_CDR_USERNAME);
    await page.getByLabel("CDR password").fill(REMOTE_CDR_PASSWORD);
    await expectNoAxeViolations(page);
    await page.getByRole("button", { name: "Check the CDR" }).click();
    const status = page.getByRole("status").filter({ hasText: "The CDR passed the check" });
    await expect(status).toBeVisible();
    await expect(status).toContainText("ITS-REST 1.1.0");
    // "What your app connects to" follows the checked CDR (docs/architecture.md 3.13, U2).
    await expect(
      page
        .getByRole("region", { name: "What your app connects to" })
        .getByRole("definition")
        .nth(2),
    ).toHaveText(
      `stub (version not reported; ITS-REST 1.1.0; the CDR you named, at ${new URL(REMOTE_BASE).host})`,
    );
    await expectNoAxeViolations(page);

    // A shared link never carries the check of this browser (docs/architecture.md 3.12, B1).
    await expect(page).toHaveURL(/cdrUrl=/);
    expect(page.url()).not.toContain("cdrDescriptor");
    expect(page.url()).not.toContain(REMOTE_CDR_PASSWORD);
    expect(page.url()).not.toContain(REMOTE_CDR_USERNAME);
    const cookies = await page.context().cookies();
    const cdrCookie = cookies.find((cookie) => cookie.name === "__Host-cdr");
    expect(cdrCookie?.httpOnly).toBe(true);
    expect(cdrCookie?.value).not.toContain(REMOTE_CDR_PASSWORD);
    const served = await page.request.get(page.url());
    expect(await served.text()).not.toContain(REMOTE_CDR_PASSWORD);

    await page.getByRole("button", { name: "Browse EHRs" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("row").filter({ hasText: STUB_EHR.discovered })).toBeVisible();
    // The remote picker reads one page; it says so in plain view (R13).
    await expect(dialog.getByText(/on the CDR, up to 50\./)).toBeVisible();
    // The dialog fades in; axe judges contrast once the animation has finished.
    await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    await expectNoAxeViolations(page);
  });

  test("launches the sample app against the CDR it names, through authorize and token, and reads it through the proxy", async ({
    page,
    context,
    baseURL,
  }) => {
    const search = new URLSearchParams({
      clientMode: "registered",
      clientType: "public",
      clientId: "sample-app",
      redirectUris: `${baseURL ?? ""}/sample-app/callback`,
      scope:
        "launch launch/episode openid profile offline_access patient/composition-*.r user/aql-*.rs",
      ehrIds: STUB_EHR.active,
    });
    await openCdrSection(page, search.toString());
    await checkWithBasicLogin(page);
    await expect(page.getByRole("region", { name: "Launch" }).getByRole("status")).toContainText(
      "Launch needs your app’s launch URL.",
    );
    const opened = context.waitForEvent("page");
    await page.getByRole("button", { name: "Launch the sample app" }).click();
    const app = await opened;

    await expect(app).toHaveTitle(/^Sign in \(simulated\)/);
    await app.getByRole("radio", { name: /Maren Okafor/ }).check();
    await app.getByRole("button", { name: "Sign in" }).click();
    await expect(app).toHaveTitle(/^Consent \(simulated\)/);
    await expectNoAxeViolations(app);
    await app.getByRole("button", { name: "Allow" }).click();
    await chooseEpisode(app, /episode-1/);

    await expect(app).toHaveURL(/\/sample-app\/?$/);
    await waitForHydration(app);
    const accessToken = await openSamplePage(app, "Access token");
    await expect(accessToken.getByRole("status")).toContainText(
      "Valid: the signature matches the issuer's key set",
    );
    // The token carries the credential sealed for its family; the proxy forwards to that CDR only.
    await accessToken.getByRole("tab", { name: "JSON" }).click();
    await expect(app.getByRole("region", { name: "Access token claims" })).toContainText(
      '"cdr": "',
    );
    // The sample app names the CDR the launch uses, never the configured one (#288).
    const named = `the CDR you named, at ${new URL(REMOTE_BASE).host}`;
    const calls = await openSamplePage(app, "Try the API");
    await expect(calls).toContainText(`forwards the call to ${named}.`);
    await calls.getByRole("button", { name: "Run the AQL query" }).click();
    await expect(calls.getByRole("status").filter({ hasText: /^Ad-hoc AQL query: / })).toHaveText(
      /^Ad-hoc AQL query: answered status 200 with \d+ rows?\.$/,
    );
    await expect(app.getByRole("table")).toContainText(STUB_EHR.discovered);
    const cdrPage = await openSamplePage(app, "CDR");
    await expect(cdrPage).toContainText(`The proxy forwards it to ${named}.`);
    expect(await app.content()).not.toContain(REMOTE_CDR_PASSWORD);
    await expectNoAxeViolations(app);
  });

  test("refuses a plain http base URL before any connection (SSRF R3)", async ({ page }) => {
    await openCdrSection(page);
    await page.getByLabel("CDR base URL").fill(REMOTE_BASE.replace("https:", "http:"));
    await page.getByRole("button", { name: "Check the CDR" }).click();
    const alert = page.getByRole("status").filter({ hasText: "The CDR cannot be used" });
    await expect(alert).toContainText("(SSRF R3)");
    await expectNoAxeViolations(page);
  });

  test("refuses a host that resolves to no address the launcher reaches (SSRF R8)", async ({
    page,
  }) => {
    await openCdrSection(page);
    await page
      .getByLabel("CDR base URL")
      .fill(REMOTE_BASE.replace(STUB_HOST, "other.example.test"));
    await page.getByRole("button", { name: "Check the CDR" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "The CDR cannot be used" }),
    ).toContainText("(SSRF R8)");
  });

  test("ships no remote CDR server code and no credential in the client bundle", () => {
    const publicDir = join(
      e2eRunDirs(Number(process.env["LAUNCHER_E2E_PORT"])).buildDir,
      "output/public",
    );
    const files = readdirSync(publicDir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(file, "latin1");
      for (const marker of [
        "cdr-credential+jwe",
        "cdr-token+jwe",
        "REMOTE_CDR_SEAL_KEY",
        REMOTE_CDR_PASSWORD,
      ]) {
        expect(text.includes(marker), `${file} holds ${marker}`).toBe(false);
      }
    }
  });
});
