// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { TestInfo } from "@playwright/test";

/**
 * Returns the client address one test run names in `X-Forwarded-For`, which the e2e launchers
 * trust as the hosted instance does behind its proxy (#287).
 *
 * Every journey reaches the launchers from 127.0.0.1, so without it they would all spend one
 * budget of the per-address limits (SSRF R15, #248). The address is an IPv6 unique local address
 * (RFC 4193) whose 40-bit global id hashes the test's title path, project, worker, repeat and
 * retry, so each run sits in a /48 of its own and the network tier of the limits counts it apart
 * too. The `test` of `hydration.ts` sends it on every request; a journey that tests a limit
 * names its address itself, with `test.use({ extraHTTPHeaders })` or `page.setExtraHTTPHeaders`.
 */
export function clientAddressFor(info: TestInfo): string {
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        info.titlePath,
        info.project.name,
        info.workerIndex,
        info.repeatEachIndex,
        info.retry,
      ]),
    )
    .digest("hex");
  // fd00::/8 plus the first 40 bits of the digest: fdXX:XXXX:XXXX::/48.
  return `fd${digest.slice(0, 2)}:${digest.slice(2, 6)}:${digest.slice(6, 10)}::1`;
}
