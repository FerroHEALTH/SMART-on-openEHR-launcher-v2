// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** A server route the method tests call, and what it should allow. */
export interface ServerRouteCase {
  /** The route id as the route tree names it. */
  readonly routeId: string;
  /** A URL path that reaches the route; a `/sim/{code}` path carries a code no check opens. */
  readonly path: string;
  /** The methods the route has its own handler for. */
  readonly declared: readonly ("GET" | "POST" | "PUT" | "DELETE")[];
  /** Whether a script on another origin may read the route's answers. */
  readonly crossOrigin: "same-origin" | "any-origin";
  /**
   * The methods the resource at `path` supports, when they differ by path below one route: the
   * proxy answers each ITS-REST resource with its own `Allow` (RFC 9110 §10.2.1).
   */
  readonly resourceMethods?: readonly ("GET" | "POST" | "PUT" | "DELETE")[];
}

const SIM = "/sim/not-a-launch-options-code";

/**
 * Every server route of the launcher. The route-tree test fails when a route is missing here, so
 * the HTTP-level method tests cover each new route.
 */
export const SERVER_ROUTES: readonly ServerRouteCase[] = [
  { routeId: "/healthz", path: "/healthz", declared: ["GET"], crossOrigin: "same-origin" },
  { routeId: "/version", path: "/version", declared: ["GET"], crossOrigin: "same-origin" },
  { routeId: "/robots.txt", path: "/robots.txt", declared: ["GET"], crossOrigin: "same-origin" },
  { routeId: "/sitemap.xml", path: "/sitemap.xml", declared: ["GET"], crossOrigin: "same-origin" },
  {
    routeId: "/.well-known/jwks.json",
    path: "/.well-known/jwks.json",
    declared: ["GET"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/.well-known/openid-configuration",
    path: "/.well-known/openid-configuration",
    declared: ["GET"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/.well-known/smart-configuration",
    path: "/.well-known/smart-configuration",
    declared: ["GET"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/auth/authorize",
    path: "/auth/authorize",
    declared: ["GET", "POST"],
    crossOrigin: "same-origin",
  },
  {
    routeId: "/auth/steps",
    path: "/auth/steps",
    declared: ["GET", "POST"],
    crossOrigin: "same-origin",
  },
  {
    routeId: "/auth/introspect",
    path: "/auth/introspect",
    declared: ["POST"],
    crossOrigin: "any-origin",
  },
  { routeId: "/auth/token", path: "/auth/token", declared: ["POST"], crossOrigin: "any-origin" },
  {
    routeId: "/auth/userinfo",
    path: "/auth/userinfo",
    declared: ["GET", "POST"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/smart-style/v1.json",
    path: "/smart-style/v1.json",
    declared: ["GET"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/sim/$code/.well-known/jwks.json",
    path: `${SIM}/.well-known/jwks.json`,
    declared: ["GET"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/sim/$code/.well-known/openid-configuration",
    path: `${SIM}/.well-known/openid-configuration`,
    declared: ["GET"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/sim/$code/.well-known/smart-configuration",
    path: `${SIM}/.well-known/smart-configuration`,
    declared: ["GET"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/sim/$code/auth/authorize",
    path: `${SIM}/auth/authorize`,
    declared: ["GET", "POST"],
    crossOrigin: "same-origin",
  },
  {
    routeId: "/sim/$code/auth/steps",
    path: `${SIM}/auth/steps`,
    declared: ["GET", "POST"],
    crossOrigin: "same-origin",
  },
  {
    routeId: "/sim/$code/auth/introspect",
    path: `${SIM}/auth/introspect`,
    declared: ["POST"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/sim/$code/auth/token",
    path: `${SIM}/auth/token`,
    declared: ["POST"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/sim/$code/auth/userinfo",
    path: `${SIM}/auth/userinfo`,
    declared: ["GET", "POST"],
    crossOrigin: "any-origin",
  },
  {
    routeId: "/openehr/rest/v1/$",
    path: "/openehr/rest/v1/ehr",
    declared: ["GET", "POST", "PUT", "DELETE"],
    crossOrigin: "any-origin",
    resourceMethods: ["GET", "POST"],
  },
  {
    routeId: "/sim/$code/openehr/rest/v1/$",
    path: `${SIM}/openehr/rest/v1/ehr`,
    declared: ["GET", "POST", "PUT", "DELETE"],
    crossOrigin: "any-origin",
    resourceMethods: ["GET", "POST"],
  },
];

/** The methods the tests send that some route may not allow; Node's client refuses TRACE and CONNECT. */
export const PROBED_METHODS = ["GET", "HEAD", "POST", "PUT", "DELETE"] as const;

/** The `Allow` value a route should send (RFC 9110 §10.2.1). */
export function expectedAllow(route: ServerRouteCase): string {
  const declared = new Set<string>(route.resourceMethods ?? route.declared);
  return ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"]
    .filter(
      (method) =>
        method === "OPTIONS" || declared.has(method) || (method === "HEAD" && declared.has("GET")),
    )
    .join(", ");
}
