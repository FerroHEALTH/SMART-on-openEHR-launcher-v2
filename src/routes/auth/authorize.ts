// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { serveAuthorizeNow } from "@/server/authorize/runtime";
import { methodPolicyHandlers, SAME_ORIGIN } from "@/server/http/method-policy";

// NOTE: SMART App Launch 2.2, "Obtain authorization code": servers support GET and POST; every
// parameter is parsed by the handler's schemas before anything is built from it.
export const Route = createFileRoute("/auth/authorize")({
  server: {
    handlers: {
      GET: ({ request }) => serveAuthorizeNow(request, { kind: "plain" }),
      POST: ({ request }) => serveAuthorizeNow(request, { kind: "plain" }),
      ...methodPolicyHandlers({ declared: ["GET", "POST"], crossOrigin: SAME_ORIGIN }),
    },
  },
});
