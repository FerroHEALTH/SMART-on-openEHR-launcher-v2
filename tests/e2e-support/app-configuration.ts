// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Locator, Page } from "@playwright/test";

/** Returns the "Configure your app with these values" list of the launch step. */
export function appConfiguration(page: Page): Locator {
  return page
    .getByRole("heading", { name: "Configure your app with these values" })
    .locator("xpath=following-sibling::dl[1]");
}

/** Returns the description of the row whose visible label is exactly `label`. */
export function appConfigurationRow(page: Page, label: string): Locator {
  return appConfiguration(page)
    .getByRole("term")
    .filter({ hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) })
    .locator("xpath=following-sibling::dd[1]");
}

/** Returns the value of the row labelled `label`, as the block shows it. */
export function appConfigurationValue(page: Page, label: string): Locator {
  return appConfigurationRow(page, label).locator("code").first();
}
