// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { Page, TestInfo } from "@playwright/test";

/**
 * Makes every request of `page` name a client address of this test run alone in
 * `X-Forwarded-For`, which the e2e launcher trusts as the hosted instance does behind its proxy.
 *
 * The per-address limits of the launcher (SSRF R15) then count this test apart from the journeys
 * that run beside it, which all reach the launcher from 127.0.0.1. Each address sits in a /24 of
 * its own, so the network tier of the limits counts it apart too.
 */
export async function useOwnClientAddress(page: Page, info: TestInfo): Promise<string> {
  const address = `10.${info.workerIndex % 256}.${(info.repeatEachIndex * 4 + info.retry) % 256}.1`;
  await page.setExtraHTTPHeaders({ "x-forwarded-for": address });
  return address;
}
