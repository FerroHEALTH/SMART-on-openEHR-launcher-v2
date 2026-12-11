// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { methodPolicyHandlers } from "@/server/http/method-policy";
import { TOKEN_CROSS_ORIGIN } from "@/server/token/response";
import { serveTokenNow } from "@/server/token/runtime";

// NOTE: SMART App Launch 2.2, "Obtain access token", under a /sim/{code} issuer; the code is
// opened by the handler, as discovery opens it, before anything is built from it.
export const Route = createFileRoute("/sim/$code/auth/token")({
  server: {
    handlers: {
      POST: ({ request, params }) => serveTokenNow(request, { kind: "sim", code: params.code }),
      ...methodPolicyHandlers({ declared: ["POST"], crossOrigin: TOKEN_CROSS_ORIGIN }),
    },
  },
});
