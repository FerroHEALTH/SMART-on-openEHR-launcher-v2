// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { methodPolicyHandlers } from "@/server/http/method-policy";
import { USERINFO_CROSS_ORIGIN } from "@/server/userinfo/response";
import { serveUserInfoNow } from "@/server/userinfo/runtime";

// NOTE: OpenID Connect Core 1.0 §5.3, under a /sim/{code} issuer; the code is opened by the
// handler, as discovery opens it, before anything is built from it.
export const Route = createFileRoute("/sim/$code/auth/userinfo")({
  server: {
    handlers: {
      GET: ({ request, params }) => serveUserInfoNow(request, { kind: "sim", code: params.code }),
      POST: ({ request, params }) => serveUserInfoNow(request, { kind: "sim", code: params.code }),
      ...methodPolicyHandlers({ declared: ["GET", "POST"], crossOrigin: USERINFO_CROSS_ORIGIN }),
    },
  },
});
