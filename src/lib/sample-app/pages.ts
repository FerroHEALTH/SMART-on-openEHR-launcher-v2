// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";

/** The pages of the sample app, in the order its menu lists them. */
export const SAMPLE_PAGES = [
  { id: "overview", title: "Overview", group: undefined },
  { id: "try-api", title: "Try the API", group: undefined },
  { id: "access-token", title: "Access token", group: "Tokens" },
  { id: "id-token", title: "ID token", group: "Tokens" },
  { id: "refresh-token", title: "Refresh token", group: "Tokens" },
  { id: "user", title: "User", group: "Context" },
  { id: "ehr", title: "EHR", group: "Context" },
  { id: "episode", title: "Episode", group: "Context" },
  { id: "cdr", title: "CDR", group: "Server" },
  { id: "smart-configuration", title: "SMART configuration", group: "Server" },
  { id: "token-response", title: "Token response", group: "Server" },
] as const;

/** The id of one page of the sample app, as its URL carries it in `?page=`. */
export type SamplePageId = (typeof SAMPLE_PAGES)[number]["id"];

/** The page the sample app shows when the URL names none. */
export const DEFAULT_PAGE: SamplePageId = "overview";

const PAGE_IDS = SAMPLE_PAGES.map((page) => page.id) as [SamplePageId, ...SamplePageId[]];

/**
 * The search params of the sample app's home: the page it shows. An unknown or missing page is
 * the overview, so an old or altered link still opens the app.
 */
export const sampleAppSearchSchema = z.object({
  page: z.enum(PAGE_IDS).default(DEFAULT_PAGE).catch(DEFAULT_PAGE),
});

/** Returns the title of a page. */
export function pageTitleOf(id: SamplePageId): string {
  return SAMPLE_PAGES.find((page) => page.id === id)?.title ?? "Overview";
}

/** One group of the menu: an optional label and its pages. */
export interface PageGroup {
  readonly label: string | undefined;
  readonly pages: readonly (typeof SAMPLE_PAGES)[number][];
}

/** Returns the pages grouped as the menu shows them, the ungrouped ones first. */
export function pageGroups(): readonly PageGroup[] {
  const groups: { label: string | undefined; pages: (typeof SAMPLE_PAGES)[number][] }[] = [];
  for (const page of SAMPLE_PAGES) {
    const last = groups.at(-1);
    if (last !== undefined && last.label === page.group) last.pages.push(page);
    else groups.push({ label: page.group, pages: [page] });
  }
  return groups;
}
