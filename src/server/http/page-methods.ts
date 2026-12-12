// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createMiddleware, getRouterInstance } from "@tanstack/react-start";
import { answerOptions, type MethodPolicy, refuseMethod, SAME_ORIGIN } from "./method-policy";

/** A page is read by navigation only: `GET`, with `HEAD` and `OPTIONS` from the method policy. */
export const PAGE_METHOD_POLICY: MethodPolicy = { declared: ["GET"], crossOrigin: SAME_ORIGIN };

/** What the request path reaches, as the router matches it. */
export type RequestTarget = "page" | "server-route" | "not-found";

/** The part of a route the classification reads. */
interface MatchedRoute {
  readonly options: { readonly server?: { readonly handlers?: unknown } };
}

/**
 * Classifies the router's match for a path: a route with server handlers owns its methods
 * (`methodPolicyHandlers`), a fuzzy match under `**` is no resource, and any other route is a page.
 */
export function classifyTarget(
  rawParams: Readonly<Record<string, string>>,
  foundRoute: MatchedRoute | undefined,
): RequestTarget {
  if (foundRoute === undefined || rawParams["**"] !== undefined) {
    return "not-found";
  }
  return foundRoute.options.server?.handlers === undefined ? "page" : "server-route";
}

/**
 * Answers a method on a page: `undefined` lets `GET` and `HEAD` render, `OPTIONS` gets 204 with
 * `Allow`, and every other method the 405 or 501 of `refuseMethod`.
 */
export function answerPageMethod(method: string): Response | undefined {
  if (isNavigationMethod(method)) {
    return undefined;
  }
  if (method.toUpperCase() === "OPTIONS") {
    return answerOptions(PAGE_METHOD_POLICY);
  }
  return refuseMethod(method, PAGE_METHOD_POLICY);
}

function isNavigationMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === "GET" || upper === "HEAD";
}

/**
 * Answers a method on the path's target: a page refuses what it does not support, and every other
 * target, or a `GET` or `HEAD`, goes on to `next`.
 *
 * @param targetOf - Looks the path's target up; called only for a method a page might refuse.
 */
export async function checkPageMethod<T>(
  method: string,
  targetOf: () => Promise<RequestTarget>,
  next: () => T,
): Promise<Response | Awaited<T>> {
  // NOTE: RFC 9110 §15.5.6: 405 says the method is known but the target resource does not
  // support it, so a path with no resource keeps its 404 and a server route its own policy.
  if (isNavigationMethod(method) || (await targetOf()) !== "page") {
    return await next();
  }
  return answerPageMethod(method) ?? (await next());
}

/**
 * Refuses a method a page does not support, for every page under the root route.
 *
 * Attached as the root route's server middleware, it runs for every router request and never for
 * a server function call, which Start dispatches under its own base path before the router.
 */
export const pageMethodMiddleware = createMiddleware().server(({ request, pathname, next }) =>
  checkPageMethod(request.method, () => routerTarget(pathname), next),
);

/**
 * Looks up what the request path reaches in the registered router.
 *
 * The return type is written out: the registered router's type includes the root route, which
 * holds this middleware, so an inferred type would be circular.
 */
export async function routerTarget(pathname: string): Promise<RequestTarget> {
  const router = await getRouterInstance();
  const [, rawParams, foundRoute] = router.getMatchedRoutes(pathname);
  return classifyTarget(rawParams, foundRoute);
}
