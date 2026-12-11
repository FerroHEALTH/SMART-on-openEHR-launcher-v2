// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createServerFn } from "@tanstack/react-start";
import { setResponseHeader, setResponseStatus } from "@tanstack/react-start/server";
import { systemClock } from "../clock";
import { getLauncherOrigin } from "../config/runtime";
import { getKeyRing } from "../keys/runtime";
import { type CheckAnswer, checkRequestSchema, runCheckRequest } from "./check-request";
import type { RemoteCdrMode } from "./config";
import { browserRequest } from "./request";
import {
  getCheckLimiter,
  getRemoteAgent,
  getRemoteCdrConfig,
  getSocketBudget,
  getUrlPolicy,
} from "./runtime";

/** Returns the remote CDR mode, so the launch form shows the CDR fields only when it is on. */
export const getRemoteCdrMode = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ readonly mode: RemoteCdrMode }> => ({
    mode: (await getRemoteCdrConfig()).mode,
  }),
);

/** The answer the launch form reads: the check's outcome, or why the check was not run. */
export type CheckRemoteCdrResult =
  | CheckAnswer
  | { readonly outcome: "unavailable"; readonly description: string };

/**
 * Runs the compatibility check of a CDR the developer names and, on success, sets the sealed
 * credential cookie (docs/architecture.md section 3.12). The credential travels in this POST body
 * only, never in a URL.
 */
export const checkRemoteCdr = createServerFn({ method: "POST" })
  .validator(checkRequestSchema)
  .handler(async ({ data }): Promise<CheckRemoteCdrResult> => {
    const [remote, keys, policy, agent, limiter] = await Promise.all([
      getRemoteCdrConfig(),
      getKeyRing(),
      getUrlPolicy(),
      getRemoteAgent(),
      getCheckLimiter(),
    ]);
    const request = await browserRequest();
    const outcome = await runCheckRequest(
      data,
      { origin: request.origin, clientAddress: request.clientAddress },
      {
        origin: getLauncherOrigin(),
        remote,
        sealing: keys.sealing,
        clock: systemClock,
        policy,
        agent,
        limiter,
        budget: getSocketBudget(),
      },
    );
    if (outcome.setCookie !== undefined) setResponseHeader("Set-Cookie", outcome.setCookie);
    if (outcome.retryAfterSeconds !== undefined) {
      setResponseHeader("Retry-After", String(outcome.retryAfterSeconds));
    }
    setResponseHeader("Cache-Control", "no-store");
    if ("outcome" in outcome.body) return outcome.body;
    setResponseStatus(outcome.status);
    return { outcome: "unavailable", description: outcome.body.error_description };
  });
