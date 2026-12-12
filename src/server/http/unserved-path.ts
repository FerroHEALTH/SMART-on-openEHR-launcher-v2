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

const HTML_ONLY_PAGE_MESSAGE =
  "Not Acceptable: this page is available as text/html only; send an Accept header that allows it";

/** The body of the 406 a page gets when the request accepts no HTML. */
export const HTML_ONLY_PAGE_BODY = `${HTML_ONLY_PAGE_MESSAGE}.\n`;

/** Returns the plain 406 of a page asked for a representation other than HTML (RFC 9110 §15.5.7). */
export function htmlOnlyPageResponse(): Response {
  return new Response(HTML_ONLY_PAGE_BODY, {
    status: 406,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * Answers Start's 406 for a request that accepts no HTML in the launcher's plain style: 404 for a
 * path no route serves, and a plain-text 406 for a page.
 *
 * Start renders a page or the not-found page only for a request that accepts HTML and answers any
 * other with a JSON 406 before it renders. A server route's own answer is left alone.
 *
 * @param targetOf - Looks the path's target up; called only on a 406.
 */
export async function answerUnservedPath<T extends { readonly response: Response }>(
  targetOf: () => Promise<RequestTarget>,
  next: () => Promise<T> | T,
): Promise<T | Response> {
  const result = await next();
  if (result.response.status !== 406) return result;
  const target = await targetOf();
  switch (target) {
    // NOTE: RFC 9110 §15.5.5 and §15.5.7: a 406 says the resource has no acceptable
    // representation, which a path without a resource cannot say, so it answers 404.
    case "not-found":
      return unservedPathResponse();
    // NOTE: RFC 9110 §15.5.7: the 406 names the one representation a page has.
    case "page":
      return htmlOnlyPageResponse();
    case "server-route":
      return result;
    default: {
      const unreachable: never = target;
      return unreachable;
    }
  }
}

/**
 * The route middleware of {@link answerUnservedPath}, attached to the root route so it runs for
 * every router request.
 */
export const unservedPathMiddleware = createMiddleware().server(({ pathname, next }) =>
  answerUnservedPath(() => routerTarget(pathname), next),
);
