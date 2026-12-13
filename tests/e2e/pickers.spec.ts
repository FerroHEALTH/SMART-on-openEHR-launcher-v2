// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, test } from "../e2e-support/hydration";
import { test as ownCdrTest } from "../e2e-support/own-cdr";
import {
  basicAuthorization,
  MARKUP_FOLDER,
  STUB_CDR_PASSWORD,
  STUB_CDR_USERNAME,
  STUB_EHR,
} from "../fixtures/stub-cdr";

// WCAG 2.2 level A and AA (.claude/rules/testing.md): https://playwright.dev/docs/accessibility-testing
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
// The pickers live in the launch form; a standalone launch takes several EHRs.
const PAGE = "/?launchType=standalone";
const TITLE = "SMART on openEHR launcher";
// A second launcher on the bundled 24-EHR fixture, so the EHR list fills more than one page.
const FULL_FIXTURE = `http://localhost:${process.env["LAUNCHER_E2E_FULL_FIXTURE_PORT"] ?? ""}`;

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

const withEhrs = (...ehrIds: string[]) => `${PAGE}&ehrIds=${ehrIds.join(",")}`;
const dialog = (page: Page) => page.getByRole("dialog");
const row = (page: Page, text: string) => dialog(page).getByRole("row").filter({ hasText: text });

async function openDialog(page: Page) {
  await page.getByRole("button", { name: "Browse EHRs" }).click();
  await expect(dialog(page)).toBeVisible();
}

// Presses a key until the target has the focus, as a keyboard user would.
async function pressTo(page: Page, target: ReturnType<Page["getByRole"]>, key = "Tab", limit = 25) {
  for (let step = 0; step < limit; step += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) {
      return;
    }
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
}
const tabTo = (page: Page, target: ReturnType<Page["getByRole"]>) => pressTo(page, target);

test.describe("the pickers of the launch form", () => {
  test("render on the server with the title, heading, sandbox notice and picked EHR, and no CDR credential", async ({
    page,
  }) => {
    const response = await page.request.get(withEhrs(STUB_EHR.active));
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain("Lotte Brandsma");
    expect(html).not.toContain(STUB_CDR_PASSWORD);
    expect(html).not.toContain(basicAuthorization(STUB_CDR_USERNAME, STUB_CDR_PASSWORD));

    await page.goto(withEhrs(STUB_EHR.active));
    await expect(page).toHaveTitle(TITLE);
    await expect(
      page.getByRole("heading", { level: 1, name: "SMART on openEHR launcher" }),
    ).toBeVisible();
    await expect(page.getByText(/tokens signed with sandbox keys/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove Lotte Brandsma" })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("lists the EHRs in a dialog with badges for the exceptions only", async ({ page }) => {
    await page.goto(PAGE);
    await openDialog(page);
    await expect(dialog(page).getByRole("heading", { name: "Choose EHRs" })).toBeVisible();
    await expect(dialog(page).getByRole("searchbox", { name: "Search EHRs" })).toBeFocused();
    await expect(row(page, "Lotte Brandsma").getByRole("listitem")).toHaveCount(0);
    await expect(row(page, "Sanne Dijkhuis")).toContainText(
      "Left out of AQL results (is_queryable is false)",
    );
    await expect(row(page, "Teun Velsink")).toContainText("Read-only (is_modifiable is false)");
    await expect(row(page, "Nienke Ploeger")).toContainText("Missing on the CDR");
    await expect(row(page, "Nienke Ploeger").getByRole("checkbox")).toBeDisabled();
    await expect(row(page, STUB_EHR.discovered.slice(0, 8))).toContainText("Found on the CDR");
    await expect(row(page, STUB_EHR.discovered.slice(0, 8))).toContainText("No display data");
    await expect(dialog(page)).toContainText(
      "The list shows this launcher's demo EHRs and the other EHRs it finds on the CDR, up to 200. An EHR left out of AQL results (is_queryable is false) is not listed; add it by typing its id in the ehr_id field.",
    );
    await expectNoAxeViolations(page);
  });

  test("renders markup from the fixture and the CDR as text (#26)", async ({ page }) => {
    await page.goto(withEhrs(STUB_EHR.markup));
    await expect(page.getByRole("list", { name: "Picked EHRs" })).toContainText(
      "<b>Markup</b> <script>document.title='x'</script>",
    );
    await page.getByRole("combobox", { name: "Episode" }).click();
    await expect(page.getByRole("option").filter({ hasText: MARKUP_FOLDER }).first()).toBeVisible();
    await page.keyboard.press("Escape");
    await openDialog(page);
    await expect(row(page, "<b>Markup</b>")).toBeVisible();
    await expect(page.locator("body b, body img")).toHaveCount(0);
    await expect(page).toHaveTitle(TITLE);
  });

  test("reads each cell of an EHR row as words, with the birth date once (#188)", async ({
    page,
  }) => {
    await page.goto(withEhrs(STUB_EHR.markup));
    await openDialog(page);
    const markup = row(page, "<b>Markup</b>");
    const text = (await markup.textContent()) ?? "";
    // The deliberate markup record (patient-10) is plain text, and no two values run together.
    expect(text).toContain("<b>Markup</b> <script>document.title='x'</script>");
    const ehrId = `${STUB_EHR.markup.slice(0, 8)} (full ehr_id ${STUB_EHR.markup})`;
    expect(text).toContain(ehrId);
    expect(text).not.toContain(`${STUB_EHR.markup.slice(0, 8)}${STUB_EHR.markup}`);
    const born = text.match(/born \d{4}-\d{2}-\d{2}/g) ?? [];
    expect(born).toHaveLength(1);
    expect(text.match(/\d{4}-\d{2}-\d{2}/g)).toHaveLength(1);
    expect(text).toMatch(/\d+ born \d{4}-\d{2}-\d{2}/);
    const cells = await markup.getByRole("cell").allTextContents();
    expect(cells[3]).toMatch(/^\d+ born \d{4}-\d{2}-\d{2}$/);
    expect(cells[4]).toBe(ehrId);
    await expect(markup.getByRole("cell").nth(3)).toHaveAccessibleName(
      /^\d+ born \d{4}-\d{2}-\d{2}$/,
    );
    // The copy button's name follows the id in the cell's name.
    await expect(markup.getByRole("cell").nth(4)).toHaveAccessibleName(
      `${ehrId} Copy the ehr_id of <b>Markup</b> <script>document.title='x'</script>`,
    );
    await expect(markup).toHaveAccessibleName(
      new RegExp(
        `<b>Markup</b> <script>document\\.title='x'</script>.* \\d+ born \\d{4}-\\d{2}-\\d{2} ${STUB_EHR.markup.slice(0, 8)} \\(full ehr_id ${STUB_EHR.markup}\\)`,
      ),
    );
    await expect(page.locator("body b, body img")).toHaveCount(0);
    await expectNoAxeViolations(page);
  });

  test("searches, filters and sorts the EHRs and announces the count", async ({ page }) => {
    await page.goto(PAGE);
    await openDialog(page);
    const search = dialog(page).getByRole("searchbox", { name: "Search EHRs" });
    await search.fill("velsink");
    await expect(dialog(page).getByRole("row")).toHaveCount(2);
    await expect(
      dialog(page).getByRole("status").filter({ hasText: "Showing 1 of 9 EHRs, 0 picked." }),
    ).toBeVisible();
    await search.fill("no such patient");
    await expect(dialog(page).getByText("No EHR matches “no such patient”")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Clear filters" }).first().click();
    await expect(search).toHaveValue("");
    await search.fill(STUB_EHR.discovered.slice(0, 13));
    await expect(row(page, "Found on the CDR")).toBeVisible();
    await search.fill("");

    await dialog(page).getByRole("combobox", { name: "Status", exact: true }).click();
    await page.getByRole("option", { name: "Read-only" }).click();
    await expect(dialog(page).getByRole("row")).toHaveCount(3);
    await expect(row(page, "Teun Velsink")).toBeVisible();
    await expect(row(page, "Dvořák van")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Clear filters" }).click();

    await dialog(page).getByRole("combobox", { name: "Age" }).click();
    await page.getByRole("option", { name: "65 and over" }).click();
    await expect(row(page, "Lotte Brandsma")).toBeVisible();
    await expect(row(page, "Sanne Dijkhuis")).toHaveCount(0);
    await dialog(page).getByRole("button", { name: "Clear filters" }).click();

    const nameHeader = dialog(page).getByRole("columnheader", { name: "Name" });
    await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
    await nameHeader.getByRole("button").click();
    await expect(nameHeader).toHaveAttribute("aria-sort", "descending");
    await expect(dialog(page).getByRole("row").nth(1)).toContainText("Teun Velsink");
    const ageHeader = dialog(page).getByRole("columnheader", { name: "Age" });
    await ageHeader.getByRole("button").click();
    await expect(ageHeader).toHaveAttribute("aria-sort", "ascending");
    await expect(nameHeader).toHaveAttribute("aria-sort", "none");
    await expectNoAxeViolations(page);
  });

  test("badges a deceased patient with an icon and text, shows the age at death, and still picks it", async ({
    page,
  }) => {
    await page.goto(PAGE);
    await openDialog(page);
    const infant = row(page, "Sanne Kuipers");
    await expect(infant.getByRole("listitem")).toHaveText(["Deceased"]);
    await expect(infant.getByRole("listitem").locator("svg")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    await expect(infant).toContainText("Died aged 2 months");
    await expect(infant).toContainText("born 2025-01-10, died 2025-03-28");
    const longAgo = row(page, "Dvořák van");
    await expect(longAgo.getByRole("listitem")).toHaveText([
      "Deceased",
      "Read-only (is_modifiable is false)",
    ]);
    await expect(longAgo).toContainText("Died aged 77");
    await expect(row(page, "Lotte Brandsma")).not.toContainText("Deceased");
    await expectNoAxeViolations(page);

    const pick = dialog(page).getByRole("checkbox", { name: /^Select Sanne Kuipers/ });
    await expect(pick).toBeEnabled();
    await pick.check();
    await dialog(page).getByRole("button", { name: "Use 1 EHR" }).click();
    await expect(page).toHaveURL(new RegExp(`ehrIds=.*${STUB_EHR.deceasedInfant}`));
    await expect(page.getByRole("button", { name: "Remove Sanne Kuipers" })).toBeVisible();
  });

  test("filters by vital status, and an age band keeps a deceased patient", async ({ page }) => {
    await page.goto(PAGE);
    await openDialog(page);
    const vital = dialog(page).getByRole("combobox", { name: "Vital status" });
    await vital.click();
    await page.getByRole("option", { name: "Deceased" }).click();
    await expect(dialog(page).getByRole("row")).toHaveCount(3);
    await expect(row(page, "Sanne Kuipers")).toBeVisible();
    await expect(row(page, "Dvořák van")).toBeVisible();
    await expect(
      dialog(page).getByRole("status").filter({ hasText: "Showing 2 of 9 EHRs" }),
    ).toBeVisible();
    await expectNoAxeViolations(page);

    await dialog(page).getByRole("combobox", { name: "Age" }).click();
    await page.getByRole("option", { name: "65 and over" }).click();
    await expect(dialog(page).getByRole("row")).toHaveCount(2);
    await expect(row(page, "Dvořák van")).toBeVisible();

    await dialog(page).getByRole("button", { name: "Clear filters" }).click();
    await vital.click();
    await page.getByRole("option", { name: "Living" }).click();
    await expect(row(page, "Sanne Kuipers")).toHaveCount(0);
    await expect(row(page, "Dvořák van")).toHaveCount(0);
    await expect(row(page, "Lotte Brandsma")).toBeVisible();
    await expect(row(page, "No display data")).toHaveCount(0);
  });

  test("shows a newborn with no given name, aged in days, and sorts it first by age", async ({
    page,
  }) => {
    await page.goto(PAGE);
    await openDialog(page);
    const newborn = row(page, "No given name");
    await expect(newborn).toContainText("Bakker");
    await expect(newborn).toContainText("9 days");
    await expect(newborn.getByRole("listitem")).toHaveCount(0);
    await expect(
      dialog(page).getByRole("checkbox", { name: /^Select Bakker, EHR db0394cf/ }),
    ).toBeEnabled();
    await dialog(page).getByRole("columnheader", { name: "Age" }).getByRole("button").click();
    await expect(dialog(page).getByRole("row").nth(1)).toContainText("Bakker");
    await expect(dialog(page).getByRole("row").nth(2)).toContainText("Sanne Kuipers");
    await expectNoAxeViolations(page);
  });

  test("finds a name with diacritics typed with or without them, and sorts it by its letters", async ({
    page,
  }) => {
    await page.goto(PAGE);
    await openDialog(page);
    const search = dialog(page).getByRole("searchbox", { name: "Search EHRs" });
    for (const typed of ["dvorak van", "Łukasz", "lukasz wilhelmus"]) {
      await search.fill(typed);
      await expect(dialog(page).getByRole("row")).toHaveCount(2);
      await expect(row(page, "Dvořák van")).toBeVisible();
    }
    await search.fill("");
    await expect(dialog(page).getByRole("row")).toHaveCount(10);
    // Sorted by name, Dvořák comes after Dijkhuis and before Kuipers, never after the Z.
    const rows = await dialog(page).getByRole("row").allTextContents();
    const at = (name: string) => rows.findIndex((text) => text.includes(name));
    expect(at("Dijkhuis")).toBeLessThan(at("Dvořák"));
    expect(at("Dvořák")).toBeLessThan(at("Kuipers"));
  });

  test("wraps a very long name and gives its control the full name", async ({ page }) => {
    const full =
      "Łukasz Wilhelmus Cornelis Theodorus Dvořák van Oldenbarnevelt-Rijnsburger tot Westerveld en Zuylenstein";
    await page.goto(PAGE);
    await openDialog(page);
    await expect(row(page, "Zuylenstein")).toContainText(full);
    await expect(
      dialog(page).getByRole("checkbox", { name: `Select ${full}, EHR 82f031e7` }),
    ).toBeEnabled();
    await expectNoAxeViolations(page);
  });

  test("picks an EHR, an episode and a practitioner by keyboard alone", async ({ page }) => {
    await page.goto(PAGE);
    const browse = page.getByRole("button", { name: "Browse EHRs" });
    await tabTo(page, browse);
    await page.keyboard.press("Enter");
    const search = dialog(page).getByRole("searchbox", { name: "Search EHRs" });
    await expect(search).toBeFocused();
    await page.keyboard.type("lotte");
    // The search applies after a pause, and a row it removes takes the focus with it, so the
    // journey tabs on once the list shows the one EHR the search matches, as a user would see.
    await expect(dialog(page)).toContainText(/Showing 1 of \d+ EHRs, 0 picked\./);
    const lotte = dialog(page).getByRole("checkbox", { name: /^Select Lotte Brandsma/ });
    await tabTo(page, lotte);
    await page.keyboard.press("Space");
    await expect(lotte).toBeChecked();
    await expect(dialog(page)).toContainText("1 picked: Lotte Brandsma");
    const use = dialog(page).getByRole("button", { name: "Use 1 EHR" });
    await tabTo(page, use);
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveCount(0);
    await expect(browse).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`ehrIds=.*${STUB_EHR.active}`));

    const episode = page.getByRole("combobox", { name: "Episode" });
    await tabTo(page, episode);
    await page.keyboard.press("Enter");
    const cardiology = page.getByRole("option", { name: /Cardiology outpatient episode/ });
    // With no episode chosen the form asks during the launch, so that option has the focus.
    await expect(page.getByRole("option", { name: "Ask during the launch" })).toBeFocused();
    // Radix moves the focus after the key is up, so the journey waits for each step.
    await page.keyboard.press("ArrowDown");
    await expect(cardiology).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/episodeId=episodes%2Fepisode-1/);

    const practitioners = page.getByRole("combobox", { name: "Practitioners", exact: true });
    // The help says what the pick means for the token, never the launcher's internals (#195).
    await expect(practitioners).toHaveAccessibleDescription(
      "The one who signs in becomes the token’s sub. With none picked, the sign-in screen offers every practitioner.",
    );
    // The practitioners come before the episode, one Shift+Tab back.
    await pressTo(page, practitioners, "Shift+Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("combobox", { name: "Search practitioners" })).toBeFocused();
    await page.keyboard.type("okafor");
    await expect(page.getByRole("option")).toHaveText([/Maren Okafor/]);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/practitionerIds=.*practitioner-01/);
    await expect(practitioners).toContainText("Maren Okafor");

    await page.reload();
    await expect(page.getByRole("button", { name: "Remove Lotte Brandsma" })).toBeVisible();
    await expect(practitioners).toContainText("Maren Okafor");
    await expect(episode).toContainText("Cardiology outpatient episode");
    await expectNoAxeViolations(page);
  });

  test("keeps the picks a draft until Use, and Escape discards them", async ({ page }) => {
    await page.goto(withEhrs(STUB_EHR.active));
    await openDialog(page);
    await dialog(page)
      .getByRole("checkbox", { name: /^Select Teun Velsink/ })
      .check();
    await expect(dialog(page)).toContainText("2 picked: Lotte Brandsma and Teun Velsink");
    await dialog(page).getByRole("button", { name: "Show picked only" }).click();
    await expect(dialog(page).getByRole("row")).toHaveCount(3);
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Remove Teun Velsink" })).toHaveCount(0);

    await openDialog(page);
    await dialog(page).getByRole("checkbox", { name: "Select all shown" }).check();
    await expect(dialog(page).getByRole("button", { name: "Use 8 EHRs" })).toBeVisible();
    await dialog(page).getByRole("button", { name: "Clear", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Use no EHR" }).click();
    await expect(page.getByText("No EHR picked")).toBeVisible();
  });

  test("takes exactly one EHR with radio items for an EHR launch", async ({ page }) => {
    await page.goto("/?launchType=ehr");
    await openDialog(page);
    await expect(dialog(page).getByRole("heading", { name: "Choose the EHR" })).toBeVisible();
    await expect(dialog(page).getByRole("checkbox")).toHaveCount(0);
    await dialog(page)
      .getByRole("radio", { name: /^Select Lotte Brandsma/ })
      .check();
    await row(page, "Teun Velsink").getByRole("cell").nth(1).click();
    await expect(dialog(page).getByRole("radio", { name: /^Select Teun Velsink/ })).toBeChecked();
    await expect(
      dialog(page).getByRole("radio", { name: /^Select Lotte Brandsma/ }),
    ).not.toBeChecked();
    await expect(
      dialog(page).getByRole("radio", { name: /^Select Nienke Ploeger/ }),
    ).toBeDisabled();
    await expectNoAxeViolations(page);
    await dialog(page).getByRole("button", { name: "Use this EHR" }).click();
    await expect(page).toHaveURL(new RegExp(`ehrIds=.*${STUB_EHR.notModifiable}`));
    await expect(page.getByText("This EHR has no directory, so it has no episodes.")).toBeVisible();
  });

  test("offers the episodes only while exactly one EHR is picked", async ({ page }) => {
    await page.goto(PAGE);
    await expect(page.getByText("Pick exactly one EHR to choose its episode.")).toBeVisible();
    await page.getByRole("combobox", { name: "Episode" }).click();
    await expect(page.getByRole("option")).toHaveCount(2);
    await page.getByRole("option", { name: "No episode" }).click();
    await expect(page).toHaveURL(/episodeMode=none/);
    await page.goto(withEhrs(STUB_EHR.active, STUB_EHR.notModifiable));
    await expect(page.getByText("Pick exactly one EHR to choose its episode.")).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("adds an ehr_id typed by hand only when the CDR holds it", async ({ page }) => {
    await page.goto(PAGE);
    await openDialog(page);
    await dialog(page).getByRole("button", { name: "Add an EHR by its ehr_id" }).click();
    const entry = dialog(page).getByRole("textbox", { name: "ehr_id" });
    await entry.fill("not-a-uuid");
    await entry.press("Enter");
    await expect(dialog(page).getByRole("alert").filter({ hasText: "8-4-4-4-12" })).toBeVisible();
    await expect(entry).toHaveAttribute("aria-invalid", "true");

    await entry.fill("99999999-9999-4999-8999-999999999999");
    await dialog(page).getByRole("button", { name: "Add EHR" }).click();
    await expect(
      dialog(page).getByRole("alert").filter({ hasText: "holds no EHR with ehr_id 99999999" }),
    ).toBeVisible();

    await entry.fill(STUB_EHR.typedOnly);
    await dialog(page).getByRole("button", { name: "Add EHR" }).click();
    await expect(row(page, "Added by ehr_id")).toContainText(
      "Left out of AQL results (is_queryable is false)",
    );
    await expectNoAxeViolations(page);
    await dialog(page).getByRole("button", { name: "Use 1 EHR" }).click();
    await expect(page).toHaveURL(new RegExp(STUB_EHR.typedOnly));
  });

  test("checks an episodeId typed by hand against the EHR's directory", async ({ page }) => {
    await page.goto(withEhrs(STUB_EHR.active));
    await page.getByRole("button", { name: "Type an episode path" }).click();
    const entry = page.getByRole("textbox", { name: "episodeId" });
    await entry.fill("episodes/no-such-episode");
    await entry.press("Enter");
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "has no folder at the path episodes/no-such-episode" }),
    ).toBeVisible();
    await entry.fill("summaries");
    await page.getByRole("button", { name: "Use episode" }).click();
    await expect(page).toHaveURL(/episodeId=summaries/);
    await expect(page.getByRole("combobox", { name: "Episode" })).toContainText("Typed by hand");
    await expectNoAxeViolations(page);
  });

  test("copies an ehr_id and announces it", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(PAGE);
    await openDialog(page);
    await dialog(page).getByRole("button", { name: "Copy the ehr_id of Lotte Brandsma" }).click();
    await expect(page.getByText("Copied: ehr_id of Lotte Brandsma.")).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(STUB_EHR.active);
  });

  ownCdrTest(
    "shows a failed EHR read as an error, and Try again recovers",
    async ({ page, cdr }) => {
      cdr.failNext(`/ehr/${STUB_EHR.active}`);
      await page.goto(withEhrs(STUB_EHR.active));
      const alert = page.getByRole("alert").filter({ hasText: "The EHR list could not be read" });
      await expect(alert).toContainText("answered 500");
      await expectNoAxeViolations(page);
      await alert.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByRole("button", { name: "Remove Lotte Brandsma" })).toBeVisible();
    },
  );

  ownCdrTest(
    "shows a failed episode read as an error, and Try again recovers",
    async ({ page, cdr }) => {
      cdr.failNext(`/ehr/${STUB_EHR.active}/directory`);
      await page.goto(withEhrs(STUB_EHR.active));
      const alert = page.getByRole("alert").filter({ hasText: "The episodes could not be read" });
      await expect(alert).toBeVisible();
      await alert.getByRole("button", { name: "Try again" }).click();
      await page.getByRole("combobox", { name: "Episode" }).click();
      await expect(
        page.getByRole("option", { name: /Cardiology outpatient episode/ }),
      ).toBeVisible();
    },
  );

  test("reflows at 320 CSS px without scrolling the page sideways (WCAG 1.4.10)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(withEhrs(STUB_EHR.active));
    await expect(page.getByRole("button", { name: "Remove Lotte Brandsma" })).toBeVisible();
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    expect(await overflow()).toBeLessThanOrEqual(0);
    await openDialog(page);
    await expect(row(page, "Lotte Brandsma")).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await expect(row(page, "Zuylenstein")).toBeVisible();
    await expect(row(page, "Sanne Kuipers")).toContainText("Deceased");
    expect(await overflow()).toBeLessThanOrEqual(0);
    await expectNoAxeViolations(page);
  });
});

test.describe("the EHR picker on the bundled fixture, more than one page long (#165)", () => {
  async function addByEhrId(page: Page, ehrId: string) {
    await dialog(page).getByRole("button", { name: "Add an EHR by its ehr_id" }).click();
    await dialog(page).getByRole("textbox", { name: "ehr_id" }).fill(ehrId);
    await dialog(page).getByRole("button", { name: "Add EHR" }).click();
  }

  test("shows, picks and focuses an EHR added by ehr_id behind a filter, and says so", async ({
    page,
  }) => {
    await page.goto(`${FULL_FIXTURE}${PAGE}`);
    await openDialog(page);
    await expect(dialog(page).getByText("Page 1 of 3", { exact: true })).toBeVisible();
    await dialog(page).getByRole("combobox", { name: "Sex" }).click();
    await page.getByRole("option", { name: "Female" }).click();
    await expect(row(page, "Lotte Brandsma")).toBeVisible();

    await addByEhrId(page, STUB_EHR.typedOnly);
    const added = dialog(page).getByRole("checkbox", { name: `Select EHR ${STUB_EHR.typedOnly}` });
    await expect(added).toBeVisible();
    await expect(added).toBeChecked();
    await expect(added).toBeFocused();
    await expect(row(page, STUB_EHR.typedOnly)).toContainText("Added by ehr_id");
    await expect(dialog(page).getByRole("combobox", { name: "Sex" })).toContainText("Any");
    await expect(dialog(page).getByText("Page 3 of 3", { exact: true })).toBeVisible();
    await expect(
      dialog(page)
        .getByRole("status")
        .filter({ hasText: `Added and picked EHR ${STUB_EHR.typedOnly}, on page 3 of 3.` }),
    ).toContainText("The search and the filters are cleared to show it.");
    await expect(dialog(page).getByRole("button", { name: "Use 1 EHR" })).toBeVisible();
    await expectNoAxeViolations(page);
  });

  test("turns to the page of an EHR added by ehr_id, and picks it alone for an EHR launch", async ({
    page,
  }) => {
    await page.goto(`${FULL_FIXTURE}/?launchType=ehr`);
    await openDialog(page);
    await expect(dialog(page).getByRole("columnheader", { name: "Name" })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    await expect(row(page, "Teun Velsink")).toHaveCount(0);

    await addByEhrId(page, STUB_EHR.notModifiable);
    const added = dialog(page).getByRole("radio", { name: /^Select Teun Velsink/ });
    await expect(added).toBeChecked();
    await expect(added).toBeFocused();
    await expect(dialog(page).getByText("Page 3 of 3", { exact: true })).toBeVisible();
    await expect(dialog(page)).toContainText("1 picked: Teun Velsink");
    const notice = dialog(page)
      .getByRole("status")
      .filter({ hasText: "Added and picked Teun Velsink, EHR 7c3c2bae, on page 3 of 3." });
    await expect(notice).toBeVisible();
    await expect(notice).not.toContainText("cleared");
    await expectNoAxeViolations(page);
  });

  test("shows an ehr_id typed again that is already picked, on its page and past the filters", async ({
    page,
  }) => {
    await page.goto(`${FULL_FIXTURE}/?launchType=ehr`);
    await openDialog(page);
    await expect(dialog(page)).toContainText("1 picked: Lotte Brandsma");
    await dialog(page).getByRole("columnheader", { name: "Name" }).getByRole("button").click();
    await dialog(page).getByRole("combobox", { name: "Sex" }).click();
    await page.getByRole("option", { name: "Male", exact: true }).click();
    await expect(row(page, "Lotte Brandsma")).toHaveCount(0);

    await addByEhrId(page, STUB_EHR.active);
    const picked = dialog(page).getByRole("radio", { name: /^Select Lotte Brandsma/ });
    await expect(picked).toBeChecked();
    await expect(picked).toBeFocused();
    await expect(dialog(page).getByRole("combobox", { name: "Sex" })).toContainText("Any");
    await expect(dialog(page).getByText("Page 3 of 3", { exact: true })).toBeVisible();
    await expect(dialog(page).getByRole("textbox", { name: "ehr_id" })).not.toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(
      dialog(page)
        .getByRole("status")
        .filter({ hasText: "Lotte Brandsma, EHR c89b7177 is already picked, on page 3 of 3." }),
    ).toContainText("The search and the filters are cleared to show it.");
    await expect(dialog(page)).toContainText("1 picked: Lotte Brandsma");
    await expectNoAxeViolations(page);
  });
});
