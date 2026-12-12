// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createMiddleware } from "@tanstack/react-start";
import { robotsTagFor } from "../site/crawl";

/**
 * Sets `X-Robots-Tag: noindex` on the answer when the request path is no page people should
 * find; see {@link robotsTagFor}. Every server route, page and server function call passes it.
 */
export async function markNoindex<T extends { readonly response: Response }>(
  pathname: string,
  next: () => Promise<T> | T,
): Promise<T> {
  const result = await next();
  const tag = robotsTagFor(pathname);
  if (tag !== undefined) result.response.headers.set("X-Robots-Tag", tag);
  return result;
}

/** The request middleware of {@link markNoindex}. */
export const robotsTagMiddleware = createMiddleware().server(({ request, next }) =>
  markNoindex(new URL(request.url).pathname, next),
);
