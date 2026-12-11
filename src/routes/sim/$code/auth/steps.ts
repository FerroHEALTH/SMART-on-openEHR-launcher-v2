// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { serveStepsNow } from "@/server/authorize/steps/runtime";
import { methodPolicyHandlers, SAME_ORIGIN } from "@/server/http/method-policy";

// NOTE: SMART on openEHR, "Context Selection", under a /sim/{code} issuer; the code is opened and
// the authorize parameters, the form and the step token parsed before the handler acts.
export const Route = createFileRoute("/sim/$code/auth/steps")({
  server: {
    handlers: {
      GET: ({ request, params }) => serveStepsNow(request, { kind: "sim", code: params.code }),
      POST: ({ request, params }) => serveStepsNow(request, { kind: "sim", code: params.code }),
      ...methodPolicyHandlers({ declared: ["GET", "POST"], crossOrigin: SAME_ORIGIN }),
    },
  },
});
