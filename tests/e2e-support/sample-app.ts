// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { FrameLocator, Locator, Page } from "@playwright/test";
import { expect } from "./hydration";

/** The accessible name of the sample app's menu: the side menu, or the select below `lg`. */
export const SAMPLE_MENU = "Sample app pages";

/** Returns the page of the sample app on show, or another titled region, by its name. */
export function sampleSection(target: Page | FrameLocator, name: string): Locator {
  return target.getByRole("region", { name, exact: true });
}

/**
 * Opens one page of the sample app from its menu, as a reader would: the side menu's link on a
 * wide screen, the select on a narrow one or in a narrow frame. Returns the page's region.
 */
export async function openSamplePage(target: Page | FrameLocator, name: string): Promise<Locator> {
  // Only the menu on show has the role: the other is display: none at this width.
  const menus = target.getByRole("navigation", { name: SAMPLE_MENU });
  await expect(menus).toBeVisible();
  const link = menus.getByRole("link", { name, exact: true });
  if (await link.isVisible()) {
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
  } else {
    await menus.getByRole("combobox", { name: "Page" }).selectOption({ label: name });
  }
  const page = sampleSection(target, name);
  await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  return page;
}
