// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { isNotFound } from "@tanstack/react-router";
import { errorNameOf, type Logger, newRequestId, serverLog } from "../log/logger";

/** The body of the 500 the server answers for an unexpected error: no message, no stack. */
export const UNEXPECTED_ERROR_BODY = "Internal Server Error";

/** Returns the plain 500 a request that failed unexpectedly gets (RFC 9110 §15.6.1). */
export function unexpectedErrorResponse(): Response {
  return new Response(UNEXPECTED_ERROR_BODY, {
    status: 500,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Runs `next` and answers an error it throws with a plain 500, logging the error's name alone.
 *
 * A thrown `Response` or `notFound()` is the framework's own signal and passes on, as does any
 * error once the client has gone (`signal` aborted), which Start disposes of itself.
 */
export async function answerUnexpected<T>(
  next: () => T,
  signal: AbortSignal,
  logger: Logger = serverLog,
): Promise<Awaited<T> | Response> {
  try {
    return await next();
  } catch (error) {
    if (signal.aborted || error instanceof Response || isNotFound(error)) throw error;
    // NOTE: ASVS 5.0 16.5.1: the client gets a generic message; the log names the error's type,
    // never its message or stack, which may quote a secret.
    logger.log({
      event: "server.unexpected-error",
      requestId: newRequestId(),
      error: errorNameOf(error),
      status: 500,
    });
    return unexpectedErrorResponse();
  }
}
