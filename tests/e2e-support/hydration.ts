// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { test as base, expect, type FrameLocator, type Page } from "@playwright/test";
import { clientAddressFor } from "./client-address";

/** The attribute the root document sets on `<html>`: "false" from the server, "true" once React owns the page. */
export const HYDRATED_ATTRIBUTE = "data-hydrated";

// Under full parallel load the client bundle can take longer than the default expect timeout.
const HYDRATION_TIMEOUT_MS = 20_000;

/**
 * Waits until the launcher page in `target` is hydrated, so a click or a fill reaches a control
 * whose handler is attached. Use it on a page the spec did not reach through the `page` fixture's
 * `goto` or `reload`: a popup, a frame, or a document a native form or link opened.
 */
export async function waitForHydration(target: Page | FrameLocator): Promise<void> {
  await expect(target.locator("html")).toHaveAttribute(HYDRATED_ATTRIBUTE, "true", {
    timeout: HYDRATION_TIMEOUT_MS,
  });
}

/** Waits for hydration only when the document is a launcher page still waiting for it. */
async function settle(page: Page, waitUntil: string | undefined): Promise<void> {
  // A spec that asks only for the response to start ("commit") gets the page as it arrives.
  if (waitUntil === "commit") return;
  const state = await page.locator("html").getAttribute(HYDRATED_ATTRIBUTE);
  // A JSON answer, a plain server page or another site carries no marker and never hydrates.
  if (state === "false") await waitForHydration(page);
}

/**
 * The e2e `test`: its `page` waits for hydration after every `goto` and `reload`, so a spec acts
 * only on a page that answers (#178). Every spec imports `test` from here, never from
 * `@playwright/test`; tests/unit/e2e-hydration.test.ts fails a spec that does not.
 *
 * Every context asks for reduced motion, which the app honours (src/styles/app.css), so no axe
 * scan measures a colour halfway through a transition. A spec about motion calls
 * `page.emulateMedia({ reducedMotion: "no-preference" })`.
 *
 * Every request of the context and of the `request` fixture names a client address of the test
 * run alone in `X-Forwarded-For` ({@link clientAddressFor}), so the launchers' per-address limits
 * count each test apart from the journeys beside it (#287). A journey that tests a limit names
 * its address itself, and one that sets `extraHTTPHeaders` with `test.use` sends only its own.
 */
export const test = base.extend({
  reducedMotion: "reduce",
  extraHTTPHeaders: async ({ extraHTTPHeaders }, use, testInfo) => {
    await use({ "x-forwarded-for": clientAddressFor(testInfo), ...extraHTTPHeaders });
  },
  page: async ({ page, javaScriptEnabled }, use) => {
    const goto = page.goto.bind(page);
    const reload = page.reload.bind(page);
    // With JavaScript off a page never hydrates, and the spec checks what it shows without it.
    if (javaScriptEnabled !== false) {
      page.goto = async (...args: Parameters<Page["goto"]>) => {
        const response = await goto(...args);
        await settle(page, args[1]?.waitUntil);
        return response;
      };
      page.reload = async (...args: Parameters<Page["reload"]>) => {
        const response = await reload(...args);
        await settle(page, args[0]?.waitUntil);
        return response;
      };
    }
    await use(page);
  },
});

export { expect };
