// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { type AuthorizeOutcome, toErrorDescription } from "./outcome";
import { type FlowPageContent, renderFlowPage } from "./page";

// NOTE: RFC 9700 §4.2.4: the authorization endpoint suppresses the Referer header, and no
// answer that carries a code or a launch value may be stored.
const COMMON_HEADERS = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
} as const;

/** Returns `uri` with `parameters` added to its query, keeping the query it has (RFC 6749 §3.1.2). */
export function withQuery(uri: string, parameters: Readonly<Record<string, string>>): string {
  const query = new URLSearchParams(parameters).toString();
  if (!uri.includes("?")) return `${uri}?${query}`;
  return uri.endsWith("?") || uri.endsWith("&") ? `${uri}${query}` : `${uri}&${query}`;
}

/** Returns an HTML page response of the authorize flow. */
export function htmlResponse(status: number, content: FlowPageContent): Response {
  return new Response(renderFlowPage(content), {
    status,
    headers: {
      ...COMMON_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
}

function redirect(method: string, location: string): Response {
  // NOTE: RFC 9700 §4.12: a redirect after a POST uses 303, so the browser does not resend the
  // form; a GET uses 302, as RFC 6749 §4.1.2 shows.
  return new Response(null, {
    status: method === "POST" ? 303 : 302,
    headers: { ...COMMON_HEADERS, Location: location },
  });
}

/** Maps an authorize outcome to its HTTP response, in one place. */
export function toResponse(outcome: AuthorizeOutcome, method: string): Response {
  switch (outcome.kind) {
    case "page":
      return htmlResponse(outcome.status, {
        title: "Authorization request refused - SMART on openEHR launcher",
        heading: "The authorization request was refused",
        paragraphs: [
          outcome.description,
          "The launcher does not send you back to the app, because it cannot trust the redirect URI of this request (RFC 6749 section 4.1.2.1).",
        ],
      });
    case "error-redirect":
      return redirect(
        method,
        withQuery(outcome.redirectUri, {
          error: outcome.error,
          error_description: toErrorDescription(outcome.description),
          ...(outcome.state === undefined ? {} : { state: outcome.state }),
        }),
      );
    case "code-redirect":
      return redirect(
        method,
        withQuery(outcome.redirectUri, { code: outcome.code, state: outcome.state }),
      );
    case "interaction":
      return redirect(method, outcome.location);
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}

/** Answers the simulated steps of the authorize flow, which are not built yet. */
// TODO(#21): replace with the simulated sign-in, consent and picker pages.
export function stepsPlaceholderResponse(): Response {
  return htmlResponse(501, {
    title: "Simulated sign-in not available - SMART on openEHR launcher",
    heading: "The simulated sign-in, consent and pickers are not built yet",
    paragraphs: [
      "This launch needs a simulated sign-in, a consent screen or an EHR or episode picker. The launcher does not offer these pages yet.",
      "To launch now, choose launch options that skip sign-in and consent and name exactly one EHR.",
    ],
  });
}
