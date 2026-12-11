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

/** The page name of the not-found page. */
export const NOT_FOUND_PAGE_NAME = "Page not found";

/** The page name of the page a route shows when it fails to load. */
export const ERROR_PAGE_NAME = "This page could not load";

/** The parts of a route match that decide whether the page shows an error in its place. */
export interface TitledMatch {
  readonly status: "pending" | "success" | "error" | "notFound";
  readonly _notFound?: boolean | undefined;
}

/**
 * Returns the document title for the matched routes: the error or not-found page's name when a
 * match failed, else the page's own title (WCAG 2.2 SC 2.4.2 Page Titled).
 *
 * @param page - The page's own name; empty or unset means the home page.
 */
export function matchedPageTitle(matches: readonly TitledMatch[], page?: string): string {
  for (const match of matches) {
    if (match.status === "error") return pageTitle(ERROR_PAGE_NAME);
    if (match.status === "notFound" || match._notFound === true) {
      return pageTitle(NOT_FOUND_PAGE_NAME);
    }
  }
  return pageTitle(page);
}
