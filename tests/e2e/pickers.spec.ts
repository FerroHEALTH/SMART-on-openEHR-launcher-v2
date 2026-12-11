// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
  basicAuthorization,
  MARKUP_FOLDER,
  STUB_CDR_PASSWORD,
  STUB_CDR_USERNAME,
  STUB_EHR,
} from "../fixtures/stub-cdr";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const PAGE = "/launch-context";
const TITLE = "Pick the EHR, practitioner and episode · SMART on openEHR launcher";
const STUB_CDR = `http://127.0.0.1:${Number(process.env["LAUNCHER_E2E_PORT"] ?? "3100") + 1}`;

// The stub CDR is shared, and two journeys arm a one-time failure on it, so this file runs its
// journeys in order in one worker.
test.describe.configure({ mode: "default" });

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function failNext(page: Page, prefix: string) {
  const response = await page.request.post(
    `${STUB_CDR}/__control/fail-next?prefix=${encodeURIComponent(prefix)}`,
  );
  expect(response.status()).toBe(204);
}

const ehrTable = (page: Page) => page.getByRole("table");
const row = (page: Page, text: string) => ehrTable(page).getByRole("row").filter({ hasText: text });

test.describe("the launch-context pickers", () => {
  test("render on the server with the title, heading and sandbox notice, and no CDR credential", async ({
    page,
  }) => {
    const response = await page.request.get(PAGE);
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain("Lotte Brandsma");
    expect(html).not.toContain(STUB_CDR_PASSWORD);
    expect(html).not.toContain(basicAuthorization(STUB_CDR_USERNAME, STUB_CDR_PASSWORD));

    await page.goto(PAGE);
    await expect(page).toHaveTitle(TITLE);
    await expect(
      page.getByRole("heading", { level: 1, name: "Pick the EHR, practitioner and episode" }),
    ).toBeVisible();
    await expect(
      page.getByRole("note", { name: "A test sandbox with synthetic demo data only" }),
    ).toContainText("signed with sandbox keys");
    await expectNoAxeViolations(page);
  });

  test("lists each EHR with its status on the CDR as an icon and text", async ({ page }) => {
    await page.goto(PAGE);
    await expect(row(page, "Lotte Brandsma")).toContainText("Queryable");
    await expect(row(page, "Lotte Brandsma")).toContainText("Modifiable");
    await expect(row(page, "Sanne Dijkhuis")).toContainText("Not queryable");
    await expect(row(page, "Teun Velsink")).toContainText("Not modifiable");
    await expect(row(page, "Nienke Ploeger")).toContainText("Missing from the CDR");
    await expect(row(page, "Nienke Ploeger").getByRole("checkbox")).toBeDisabled();
    await expect(row(page, STUB_EHR.discovered)).toContainText("Found by AQL");
    await expect(row(page, STUB_EHR.discovered)).toContainText("No display data");
    await expect(
      page.getByRole("note", { name: /found by an AQL population query/ }),
    ).toContainText("leaves out every EHR that is not queryable");
  });

  test("renders markup from the fixture and the CDR as text (#26)", async ({ page }) => {
    await page.goto(`${PAGE}?ehr=${encodeURIComponent(JSON.stringify([STUB_EHR.markup]))}`);
    await expect(row(page, STUB_EHR.markup)).toContainText(
      "<b>Markup</b> <script>document.title='x'</script>",
    );
    await expect(page.getByText(MARKUP_FOLDER, { exact: true })).toBeVisible();
    await expect(page.locator("main b, main img")).toHaveCount(0);
    await expect(page).toHaveTitle(TITLE);
  });

  test("searches the EHRs by name or ehr_id and announces the count", async ({ page }) => {
    await page.goto(PAGE);
    const search = page.getByRole("searchbox", { name: "Search EHRs by name or ehr_id" });
    await search.fill("velsink");
    await expect(ehrTable(page).getByRole("row")).toHaveCount(2);
    await expect(page.getByRole("status").filter({ hasText: "Showing 1 of 6 EHRs" })).toBeVisible();
    await search.fill("no such patient");
    await expect(page.getByText("No EHR matches “no such patient”")).toBeVisible();
    await search.fill(STUB_EHR.discovered.slice(0, 13));
    await expect(row(page, STUB_EHR.discovered)).toBeVisible();
  });

  test("picks an EHR, a practitioner and an episode by keyboard alone", async ({ page }) => {
    await page.goto(PAGE);
    await page.getByRole("searchbox", { name: "Search EHRs by name or ehr_id" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Reload from the CDR" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("checkbox", { name: /^Select Lotte Brandsma/ })).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page).toHaveURL(new RegExp(`ehr=.*${STUB_EHR.active}`));
    await expect(page.getByRole("status").filter({ hasText: "1 picked" })).toBeVisible();

    const noEpisode = page.getByRole("radio", { name: "No episode" });
    await expect(noEpisode).toBeChecked();
    await noEpisode.focus();
    await page.keyboard.press("ArrowDown");
    const episode = page.getByRole("radio", { name: "Cardiology outpatient episode" });
    // Radix moves the focus after the key is up, so the journey waits for it before Space.
    await expect(episode).toBeFocused();
    await page.keyboard.press("Space");
    await expect(episode).toBeChecked();
    await expect(page).toHaveURL(/episode=episodes%2Fepisode-1/);
    await expect(page.getByRole("radio", { name: "episode-2" })).toBeVisible();

    await page.getByRole("checkbox", { name: "Maren Okafor" }).focus();
    await page.keyboard.press("Space");
    await expect(page).toHaveURL(/practitioner=.*practitioner-01/);

    const summary = page.getByRole("heading", { name: "The picked launch context" }).locator("..");
    await expect(page.getByText(STUB_EHR.active, { exact: true }).last()).toBeVisible();
    await expect(page.getByText("episodes/episode-1", { exact: true }).last()).toBeVisible();
    await expect(summary).toBeVisible();

    await page.reload();
    await expect(page.getByRole("radio", { name: "Cardiology outpatient episode" })).toBeChecked();
    await expect(page.getByRole("checkbox", { name: "Maren Okafor" })).toBeChecked();
    await expectNoAxeViolations(page);
  });

  test("offers an episode only while exactly one EHR is picked", async ({ page }) => {
    await page.goto(PAGE);
    await expect(
      page.getByText("Pick exactly one EHR to choose one of its episodes."),
    ).toBeVisible();
    await page.getByRole("checkbox", { name: /^Select Teun Velsink/ }).check();
    await expect(page.getByText("This EHR has no directory, so it has no episodes")).toBeVisible();
    await page.getByRole("checkbox", { name: /^Select Lotte Brandsma/ }).check();
    await expect(
      page.getByText("Pick exactly one EHR to choose one of its episodes."),
    ).toBeVisible();
  });

  test("adds an ehr_id typed by hand only when the CDR holds it", async ({ page }) => {
    await page.goto(PAGE);
    const entry = page.getByRole("textbox", { name: "Add an EHR by its ehr_id" });
    await entry.fill("not-a-uuid");
    await entry.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "8-4-4-4-12" })).toBeVisible();
    await expect(entry).toHaveAttribute("aria-invalid", "true");

    await entry.fill("99999999-9999-4999-8999-999999999999");
    await page.getByRole("button", { name: "Add EHR" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "holds no EHR with ehr_id 99999999" }),
    ).toBeVisible();

    await entry.fill(STUB_EHR.typedOnly);
    await page.getByRole("button", { name: "Add EHR" }).click();
    await expect(row(page, STUB_EHR.typedOnly)).toContainText("Typed by hand");
    await expect(row(page, STUB_EHR.typedOnly)).toContainText("Not queryable");
    await expect(page).toHaveURL(new RegExp(STUB_EHR.typedOnly));
    await expectNoAxeViolations(page);
  });

  test("checks an episodeId typed by hand against the EHR's directory", async ({ page }) => {
    await page.goto(`${PAGE}?ehr=${encodeURIComponent(JSON.stringify([STUB_EHR.active]))}`);
    const entry = page.getByRole("textbox", { name: "Use an episodeId typed by hand" });
    await entry.fill("episodes/no-such-episode");
    await entry.press("Enter");
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "has no folder at the path episodes/no-such-episode" }),
    ).toBeVisible();
    await entry.fill("summaries");
    await page.getByRole("button", { name: "Use episode" }).click();
    await expect(page.getByRole("radio", { name: "Typed by hand" })).toBeChecked();
    await expect(page).toHaveURL(/episode=summaries/);
  });

  test("shows a failed EHR read as an error, and Try again recovers", async ({ page }) => {
    await failNext(page, `/ehr/${STUB_EHR.active}`);
    await page.goto(PAGE);
    const alert = page.getByRole("alert").filter({ hasText: "The EHR list could not be read" });
    await expect(alert).toContainText("answered 500");
    await expect(ehrTable(page)).toHaveCount(0);
    await expectNoAxeViolations(page);
    await alert.getByRole("button", { name: "Try again" }).click();
    await expect(row(page, "Lotte Brandsma")).toBeVisible();
  });

  test("shows a failed episode read as an error, and Try again recovers", async ({ page }) => {
    await failNext(page, `/ehr/${STUB_EHR.active}/directory`);
    await page.goto(`${PAGE}?ehr=${encodeURIComponent(JSON.stringify([STUB_EHR.active]))}`);
    const alert = page.getByRole("alert").filter({ hasText: "The episodes could not be read" });
    await expect(alert).toBeVisible();
    await alert.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("radio", { name: "Cardiology outpatient episode" })).toBeVisible();
  });

  test("reflows at 320 CSS px without scrolling the page sideways (WCAG 1.4.10)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(PAGE);
    await expect(row(page, "Lotte Brandsma")).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
