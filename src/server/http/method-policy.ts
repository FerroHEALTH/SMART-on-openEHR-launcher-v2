// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

/** A method a server route can declare a handler for; `HEAD` follows `GET`. */
export type DeclaredMethod = "GET" | "POST" | "PUT" | "DELETE";

/** Who may read a route's answers from a script on another origin. */
export type CrossOrigin =
  | { readonly kind: "same-origin" }
  | {
      readonly kind: "any-origin";
      /** Request headers a CORS preflight may ask for beyond the safelisted ones. */
      readonly allowHeaders: readonly string[];
    };

/** The methods a server route declares and who may call it cross-origin. */
export interface MethodPolicy {
  readonly declared: readonly DeclaredMethod[];
  readonly crossOrigin: CrossOrigin;
}

/** The handler context the policy reads; every TanStack Start route handler receives more. */
export interface MethodContext {
  readonly request: Request;
}

/** The handlers a route spreads next to its own: `OPTIONS` and the `ANY` fallback. */
export interface MethodPolicyHandlers {
  readonly OPTIONS: (context: MethodContext) => Response;
  readonly ANY: (context: MethodContext) => Response;
}

/** A route readable from any origin without credentials, such as discovery and the key set. */
export const ANY_ORIGIN: CrossOrigin = { kind: "any-origin", allowHeaders: [] };

/** A route only the launcher's own pages or a top-level navigation call. */
export const SAME_ORIGIN: CrossOrigin = { kind: "same-origin" };

// NOTE: RFC 9110 §9.1, Table 4: the methods HTTP defines; another method is unrecognized, which
// §9.1 and §15.6.2 answer with 501 rather than 405.
const RECOGNIZED_METHODS: ReadonlySet<string> = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "DELETE",
  "CONNECT",
  "OPTIONS",
  "TRACE",
]);

const ALLOW_ORDER = ["GET", "HEAD", "POST", "PUT", "DELETE", "OPTIONS"] as const;

/**
 * Lists the methods a route allows, in a fixed order: the declared ones, `HEAD` when `GET` is
 * declared (RFC 9110 §9.3.2) and `OPTIONS` (§9.3.7).
 */
export function allowedMethods(policy: MethodPolicy): readonly string[] {
  const declared = new Set<string>(policy.declared);
  return ALLOW_ORDER.filter(
    (method) =>
      method === "OPTIONS" || declared.has(method) || (method === "HEAD" && declared.has("GET")),
  );
}

/**
 * Builds the `OPTIONS` handler and the `ANY` fallback for a server route.
 *
 * Spread them next to the route's own handlers. TanStack Start sends a method without a handler
 * to `ANY`, and `HEAD` to `GET` with the body stripped; without `ANY` it would render the app's
 * HTML page with 200.
 */
export function methodPolicyHandlers(policy: MethodPolicy): MethodPolicyHandlers {
  return {
    OPTIONS: () => answerOptions(policy),
    ANY: ({ request }) => refuseMethod(request.method, policy),
  };
}

/**
 * Answers `OPTIONS` with 204 and the `Allow` header (RFC 9110 §9.3.7), plus the CORS preflight
 * headers when the route is readable from any origin.
 */
export function answerOptions(policy: MethodPolicy): Response {
  const allow = allowedMethods(policy).join(", ");
  const headers = new Headers({ Allow: allow, "Cache-Control": "no-store" });
  if (policy.crossOrigin.kind === "any-origin") {
    // NOTE: no specification governs which preflights the launcher grants: our own design, the
    // route's own methods and only the request headers the route names (WHATWG Fetch, CORS).
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Access-Control-Allow-Methods", allow);
    if (policy.crossOrigin.allowHeaders.length > 0) {
      headers.set("Access-Control-Allow-Headers", policy.crossOrigin.allowHeaders.join(", "));
    }
  }
  return new Response(null, { status: 204, headers });
}

/**
 * Refuses a method the route does not declare: 405 with `Allow` for a method HTTP defines
 * (RFC 9110 §15.5.6, §10.2.1), 501 for any other (§9.1, §15.6.2).
 *
 * @throws Error when the policy declares the method, because then the route lacks its handler.
 */
export function refuseMethod(method: string, policy: MethodPolicy): Response {
  const allowed = allowedMethods(policy);
  const upper = method.toUpperCase();
  if (allowed.includes(upper)) {
    throw new Error(
      `the route's method policy allows ${upper} but the route has no handler for it`,
    );
  }
  const recognized = RECOGNIZED_METHODS.has(upper);
  const status = recognized ? 405 : 501;
  const body = recognized
    ? `${upper} is not allowed on this resource; it allows ${allowed.join(", ")}.\n`
    : `${upper} is not a method this server implements; this resource allows ${allowed.join(", ")}.\n`;
  // NOTE: RFC 9110 §15.5.6 and §15.6.2 make both answers heuristically cacheable, so no-store
  // keeps a cache from answering a later allowed request with the refusal.
  const headers = new Headers({
    Allow: allowed.join(", "),
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (policy.crossOrigin.kind === "any-origin") {
    headers.set("Access-Control-Allow-Origin", "*");
  }
  return new Response(body, { status, headers });
}
