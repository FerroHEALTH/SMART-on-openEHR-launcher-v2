// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { methodPolicyHandlers } from "@/server/http/method-policy";
import { USERINFO_CROSS_ORIGIN } from "@/server/userinfo/response";
import { serveUserInfoNow } from "@/server/userinfo/runtime";

// NOTE: OpenID Connect Core 1.0 §5.3: GET and POST with a bearer token; the handler reads and
// checks the token before anything is built from it; the method policy refuses any other method.
export const Route = createFileRoute("/auth/userinfo")({
  server: {
    handlers: {
      GET: ({ request }) => serveUserInfoNow(request, { kind: "plain" }),
      POST: ({ request }) => serveUserInfoNow(request, { kind: "plain" }),
      ...methodPolicyHandlers({ declared: ["GET", "POST"], crossOrigin: USERINFO_CROSS_ORIGIN }),
    },
  },
});
