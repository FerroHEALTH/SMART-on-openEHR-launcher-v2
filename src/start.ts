// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createMiddleware, createStart } from "@tanstack/react-start";
import { robotsTagMiddleware } from "./server/http/robots-tag";
import { answerUnexpected } from "./server/http/unexpected-error";

/** Answers every unexpected error of a request with a plain 500 and one log line. */
const unexpectedErrorMiddleware = createMiddleware().server(({ request, next }) =>
  answerUnexpected(next, request.signal),
);

/**
 * The Start instance: every request runs through the unexpected-error middleware first, so it
 * also answers a failure of the robots tag, which marks every answer outside the indexed pages.
 */
export const startInstance = createStart(() => ({
  requestMiddleware: [unexpectedErrorMiddleware, robotsTagMiddleware],
}));
