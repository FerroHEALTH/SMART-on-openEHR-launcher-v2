// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { type Logger, newRequestId, serverLog } from "../log/logger";
import { csrfRefusalOf } from "./csrf";

/**
 * Writes the one `serverfn.csrf-refused` line of a refused server function call: a fresh request
 * id and the header that decided it, never an `Origin` or `Referer` value or a cookie.
 */
export function logCsrfRefusal(request: Request, logger: Logger = serverLog): void {
  // NOTE: ASVS 5.0 16.3.3: a refused call is logged by its deciding header only.
  logger.log({
    event: "serverfn.csrf-refused",
    requestId: newRequestId(),
    ...csrfRefusalOf(request),
    status: 403,
  });
}
