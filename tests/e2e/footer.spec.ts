// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { z } from "zod";
import { expect, test } from "../e2e-support/hydration";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const REPOSITORY = "https://github.com/FerroHEALTH/SMART-on-openEHR-launcher-v2";
const SANDBOX_STATEMENT =
  "Sandbox: synthetic data, tokens signed with sandbox keys; never use it with real patient data.";

// The e2e server runs the local build of the checked-out commit, versioned as package.json says:
// 0.0.0 is a development build, any other version a release.
const HEAD = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const VERSION = z
  .object({ version: z.string() })
  .parse(JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"))).version;
const VERSION_LINK =
  VERSION === "0.0.0"
    ? ([`dev build of commit ${HEAD}`, `${REPOSITORY}/commit/${HEAD}`] as const)
    : ([`Release notes of version ${VERSION}`, `${REPOSITORY}/releases/tag/v${VERSION}`] as const);

async function expectFooter(page: Page) {
  const footer = page.getByRole("contentinfo");
  await expect(footer).toBeVisible();
  const links = [
    ["openEHR community forum", "https://discourse.openehr.org"],
    ["an issue on GitHub", `${REPOSITORY}/issues/new/choose`],
    ["a pull request on GitHub", `${REPOSITORY}/pulls`],
    ["launcher documentation", "https://ferrohealth.github.io/SMART-on-openEHR-launcher-v2/"],
    ["security policy", `${REPOSITORY}/security/policy`],
    VERSION_LINK,
    [`Commit ${HEAD.slice(0, 8)} on GitHub, full SHA ${HEAD}`, `${REPOSITORY}/commit/${HEAD}`],
  ] as const;
  for (const [name, href] of links) {
    await expect(footer.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  }
  // The page states the sandbox once, in its header; the footer does not repeat it (U2).
  await expect(footer).not.toContainText("sandbox keys");
  await expect(page.getByText(SANDBOX_STATEMENT, { exact: true })).toHaveCount(1);
  await expect(footer.getByText("Version:")).toBeVisible();
  await expect(footer.getByText("Commit:")).toBeVisible();
}

test.describe("the footer", () => {
  test("is on the home page with the report links and the build", async ({ page }) => {
    await page.goto("/");
    await expectFooter(page);
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });

  test("is on the not-found page as well", async ({ page }) => {
    const response = await page.goto("/no-such-page");
    expect(response?.status()).toBe(404);
    await expectFooter(page);
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });

  test("is on a refused authorization request, a page of the authorize flow", async ({ page }) => {
    const response = await page.goto("/auth/authorize?response_type=code");
    expect(response?.status()).toBe(400);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "The authorization request was refused",
    );
    await expectFooter(page);
    const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(results.violations).toEqual([]);
  });

  test("reads its hidden link text as words with spaces, aloud and when copied (#184)", async ({
    page,
  }) => {
    await page.goto("/");
    const footer = page.getByRole("contentinfo");
    const [versionName] = VERSION_LINK;
    const version = footer.getByRole("link", { name: versionName, exact: true });
    // innerText is what a copy of the footer holds and what a screen reader's text view reads.
    await expect(version).toHaveText(versionName, {
      useInnerText: true,
    });
    const commit = footer.getByRole("link", { name: /^Commit / });
    await expect(commit).toHaveAccessibleName(
      `Commit ${HEAD.slice(0, 8)} on GitHub, full SHA ${HEAD}`,
    );
    await expect(commit).toHaveText(
      `Commit ${HEAD.slice(0, 8)}\u2026 on GitHub, full SHA ${HEAD}`,
      { useInnerText: true },
    );
  });

  for (const [kind, path, sandboxLine] of [
    ["the sample app", "/sample-app/", /^Sandbox: synthetic data, tokens signed with sandbox keys/],
    [
      "the sample app's launch page",
      "/sample-app/launch",
      /^Sandbox: synthetic data, tokens signed with sandbox keys/,
    ],
    [
      "the simulated EHR frame",
      "/ehr",
      /^Sandbox: synthetic data, tokens signed with sandbox keys/,
    ],
  ] as const) {
    test(`is not on ${kind}, which keeps its own sandbox line (#184)`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByText(sandboxLine)).toBeVisible();
      await expect(page.getByRole("contentinfo")).toHaveCount(0);
      const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      expect(results.violations).toEqual([]);
    });
  }

  test("is rendered on the server", async ({ request }) => {
    const html = await (await request.get("/")).text();
    expect(html).toContain(`${REPOSITORY}/commit/${HEAD}`);
  });

  test("reflows at 320 CSS px without horizontal scrolling (WCAG 1.4.10)", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    await expect(page.getByRole("contentinfo")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  });
});
