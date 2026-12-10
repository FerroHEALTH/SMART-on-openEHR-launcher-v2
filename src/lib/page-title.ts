// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** The name of the launcher, as every page title ends with it. */
export const APP_NAME = "SMART on openEHR launcher";

/**
 * Returns the document title of a page: the page name, then the launcher's name.
 *
 * A page title names the page first, so a list of tabs or a screen reader tells pages apart
 * (WCAG 2.2 SC 2.4.2 Page Titled). The home page passes no name and gets the launcher's name.
 *
 * @param page - The page's own name; empty or blank means the home page.
 */
export function pageTitle(page?: string): string {
  const name = page?.trim();
  return name ? `${name} · ${APP_NAME}` : APP_NAME;
}
