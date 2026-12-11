// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { htmlResponse, toResponse } from "../response";
import { renderStepPage } from "./render";
import type { StepsResult } from "./steps";

// NOTE: RFC 9700 §4.16: the pages may be framed only by the launcher, whose simulated EHR frame
// hosts an embedded launch; no script runs, and styles and fonts come from the launcher alone.
const STEP_PAGE_CSP =
  "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'self'";

function withCookies(response: Response, cookies: readonly string[]): Response {
  for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
  return response;
}

/** Maps a steps outcome to its HTTP response, with the cookies it sets, in one place. */
export function toStepsResponse(result: StepsResult, method: string): Response {
  const { outcome } = result;
  switch (outcome.kind) {
    case "authorize":
      return withCookies(toResponse(outcome.outcome, method), result.cookies);
    case "resume":
      return withCookies(
        toResponse({ kind: "interaction", location: outcome.location, steps: [] }, method),
        result.cookies,
      );
    case "refused":
      return htmlResponse(403, {
        title: "Simulated step refused - SMART on openEHR launcher",
        heading: "The simulated step was refused",
        paragraphs: [
          `The launcher changed nothing: ${outcome.description}.`,
          "Go back to the app and start the launch again.",
        ],
      });
    case "step":
      return withCookies(
        new Response(renderStepPage(outcome.view), {
          status: outcome.status,
          headers: {
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "X-Content-Type-Options": "nosniff",
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy": STEP_PAGE_CSP,
          },
        }),
        result.cookies,
      );
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}
