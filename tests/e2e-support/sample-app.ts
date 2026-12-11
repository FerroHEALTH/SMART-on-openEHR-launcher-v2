// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { FrameLocator, Locator, Page } from "@playwright/test";
import { expect } from "./hydration";

/** Returns one detail section of the sample app, or another titled region, by its name. */
export function sampleSection(target: Page | FrameLocator, name: string): Locator {
  return target.getByRole("region", { name, exact: true });
}

/** Returns the disclosure button in the header of a detail section of the sample app. */
export function sectionTrigger(target: Page | FrameLocator, name: string): Locator {
  return sampleSection(target, name).getByRole("heading", { level: 2 }).getByRole("button");
}

/** Opens one detail section of the sample app, as a pointer user would, and returns it. */
export async function openSection(target: Page | FrameLocator, name: string): Promise<Locator> {
  const trigger = sectionTrigger(target, name);
  if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  return sampleSection(target, name);
}
