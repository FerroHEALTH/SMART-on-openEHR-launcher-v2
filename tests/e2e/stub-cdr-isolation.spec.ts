// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Page } from "@playwright/test";
import { expect } from "../e2e-support/hydration";
import { meet } from "../e2e-support/meet";
import { test } from "../e2e-support/own-cdr";
import { MARKUP_FOLDER, STUB_EHR } from "../fixtures/stub-cdr";

// NOTE: no specification governs this: our own design; two journeys in two workers arm a failure
// each at the same moment, and each must meet only its own (#137).
test.describe.configure({ mode: "parallel" });

// Each journey arms a failure on the episodes of one EHR, which the launch form reads only for an
// EHR it holds, and loads the other journey's EHR first.
const JOURNEYS = [
  { name: "first", mine: STUB_EHR.active, theirs: STUB_EHR.markup, episode: MARKUP_FOLDER },
  {
    name: "second",
    mine: STUB_EHR.markup,
    theirs: STUB_EHR.active,
    episode: "Cardiology outpatient episode",
  },
] as const;
const PARTIES = JOURNEYS.map((journey) => journey.name);
const withEhr = (ehrId: string) => `/?launchType=standalone&ehrIds=${ehrId}`;
const failedEpisodes = (page: Page) =>
  page.getByRole("alert").filter({ hasText: "The episodes could not be read" });

for (const journey of JOURNEYS) {
  test(`the ${journey.name} journey meets only the stub CDR failure it armed`, async ({
    page,
    cdr,
  }, testInfo) => {
    cdr.failNext(`/ehr/${journey.mine}/directory`);
    await meet(testInfo, journey.name, PARTIES);

    await page.goto(withEhr(journey.theirs));
    await page.getByRole("combobox", { name: "Episode" }).click();
    await expect(
      page.getByRole("option").filter({ hasText: journey.episode }).first(),
    ).toBeVisible();
    await expect(failedEpisodes(page)).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.goto(withEhr(journey.mine));
    await expect(failedEpisodes(page)).toBeVisible();
  });
}
