// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { FrameLocator, Page } from "@playwright/test";
import { expect } from "./hydration";

/** The label the e2e fixture gives the active stub EHR's `episodes/episode-1`. */
export const EPISODE_1_LABEL = "Cardiology outpatient episode";

/**
 * Chooses an episode on the simulated episode choice, which follows consent when the app asks
 * for `launch/episode` (SMART on openEHR, "Context Selection"); `undefined` chooses none.
 */
export async function chooseEpisode(
  target: Page | FrameLocator,
  label: RegExp | string | undefined = EPISODE_1_LABEL,
): Promise<void> {
  await expect(target.getByRole("heading", { level: 1 })).toHaveText(/^Choose the episode for /);
  await target.getByRole("radio", { name: label ?? /^No episode/ }).check();
  await target.getByRole("button", { name: "Continue" }).click();
}
