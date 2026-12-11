// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { serveStepsNow } from "@/server/authorize/steps/runtime";
import { methodPolicyHandlers, SAME_ORIGIN } from "@/server/http/method-policy";

// NOTE: SMART on openEHR, "Context Selection": the simulated sign-in, consent and pickers; the
// handler parses the authorize parameters, the form and the step token before it acts.
export const Route = createFileRoute("/auth/steps")({
  server: {
    handlers: {
      GET: ({ request }) => serveStepsNow(request, { kind: "plain" }),
      POST: ({ request }) => serveStepsNow(request, { kind: "plain" }),
      ...methodPolicyHandlers({ declared: ["GET", "POST"], crossOrigin: SAME_ORIGIN }),
    },
  },
});
