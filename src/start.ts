// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createMiddleware, createServerOnlyFn, createStart } from "@tanstack/react-start";
import { getLauncherOrigin } from "./server/config/runtime";
import { createLauncherCsrfMiddleware } from "./server/http/csrf";
import { logCsrfRefusal } from "./server/http/csrf-log";
import { robotsTagMiddleware } from "./server/http/robots-tag";
import { answerUnexpected } from "./server/http/unexpected-error";
import { answerUnknownServerFn } from "./server/http/unknown-server-fn";

/**
 * Answers a call to a server function id the launcher does not serve with a plain 404, and every
 * other unexpected error of a request with a plain 500 and one log line.
 */
const unexpectedErrorMiddleware = createMiddleware().server(
  ({ request, pathname, handlerType, next }) =>
    answerUnexpected(() => answerUnknownServerFn(handlerType, pathname, next), request.signal),
);

/** Refuses a server function call that does not come from the launcher's own origin, and logs it. */
const csrfMiddleware = createLauncherCsrfMiddleware(
  createServerOnlyFn(() => getLauncherOrigin()),
  createServerOnlyFn((request: Request) => logCsrfRefusal(request)),
);

/**
 * The Start instance: every request runs through the unexpected-error middleware first, so it
 * also answers a failure of the later ones; the robots tag marks every answer outside the indexed
 * pages, the CSRF refusal included, and the CSRF middleware runs last, in front of the handlers.
 */
export const startInstance = createStart(() => ({
  requestMiddleware: [unexpectedErrorMiddleware, robotsTagMiddleware, csrfMiddleware],
}));
