// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { serveAuthorizeNow } from "@/server/authorize/runtime";
import { methodPolicyHandlers, SAME_ORIGIN } from "@/server/http/method-policy";

// NOTE: SMART App Launch 2.2, "Obtain authorization code", under a /sim/{code} issuer; the code
// is validated and opened by the handler before anything is built from it.
export const Route = createFileRoute("/sim/$code/auth/authorize")({
  server: {
    handlers: {
      GET: ({ request, params }) => serveAuthorizeNow(request, { kind: "sim", code: params.code }),
      POST: ({ request, params }) => serveAuthorizeNow(request, { kind: "sim", code: params.code }),
      ...methodPolicyHandlers({ declared: ["GET", "POST"], crossOrigin: SAME_ORIGIN }),
    },
  },
});
