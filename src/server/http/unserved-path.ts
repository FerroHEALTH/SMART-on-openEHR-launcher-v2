// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createMiddleware } from "@tanstack/react-start";
import { type RequestTarget, routerTarget } from "./page-methods";

const UNSERVED_PATH_MESSAGE = "Not Found: the launcher serves nothing at this path";

/** The body of the 404 a path the launcher does not serve gets when it asks for no HTML. */
export const UNSERVED_PATH_BODY = `${UNSERVED_PATH_MESSAGE}.\n`;

/** Returns the plain 404 of a path no route serves (RFC 9110 §15.5.5). */
export function unservedPathResponse(): Response {
  return new Response(UNSERVED_PATH_BODY, {
    status: 404,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Answers a path no route serves with 404, whatever its `Accept` header asks for.
 *
 * Start renders the not-found page only for a request that accepts HTML and answers any other
 * with 406 before it renders; this turns that 406 into a plain 404 when the path has no route,
 * and leaves the 406 of a page alone.
 *
 * @param targetOf - Looks the path's target up; called only on a 406.
 */
export async function answerUnservedPath<T extends { readonly response: Response }>(
  targetOf: () => Promise<RequestTarget>,
  next: () => Promise<T> | T,
): Promise<T | Response> {
  const result = await next();
  // NOTE: RFC 9110 §15.5.5 and §15.5.7: a 406 says the resource has no acceptable representation,
  // which a path without a resource cannot say, so it answers 404.
  if (result.response.status !== 406 || (await targetOf()) !== "not-found") {
    return result;
  }
  return unservedPathResponse();
}

/**
 * The route middleware of {@link answerUnservedPath}, attached to the root route so it runs for
 * every router request.
 */
export const unservedPathMiddleware = createMiddleware().server(({ pathname, next }) =>
  answerUnservedPath(() => routerTarget(pathname), next),
);
