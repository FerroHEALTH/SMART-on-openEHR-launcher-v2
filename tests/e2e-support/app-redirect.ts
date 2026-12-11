// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Page } from "@playwright/test";
import { REDIRECT_URI } from "../fixtures/authorize";

/**
 * Runs `act` and returns the query the app receives at its redirect URI: the `code` and `state`,
 * or the `error` (RFC 6749 §4.1.2 and §4.1.2.1).
 *
 * The app's host (`app.example.test`) does not resolve, so the journey reads the request the
 * browser makes and nothing leaves the machine. `page.route` cannot stand in for the app: it
 * never sees the request that follows the launcher's 303 or 302.
 */
export async function arriveAtApp(
  page: Page,
  act: () => Promise<unknown>,
): Promise<URLSearchParams> {
  const toApp = (r: { url(): string }) => r.url().startsWith(`${REDIRECT_URI}?`);
  const [request] = await Promise.all([
    page.waitForEvent("requestfailed", toApp),
    act().catch((error: unknown) => {
      // NOTE: a navigation to the unresolvable app host fails after the request is made.
      if (!(error instanceof Error && error.message.includes("ERR_NAME_NOT_RESOLVED"))) throw error;
    }),
  ]);
  await page.waitForURL((url) => url.protocol === "chrome-error:");
  return new URL(request.url()).searchParams;
}
