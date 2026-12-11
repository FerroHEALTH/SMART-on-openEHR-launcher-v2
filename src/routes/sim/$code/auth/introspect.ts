// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { methodPolicyHandlers } from "@/server/http/method-policy";
import { INTROSPECT_CROSS_ORIGIN } from "@/server/introspect/response";
import { serveIntrospectionNow } from "@/server/introspect/runtime";

// NOTE: RFC 7662 §2.1, under a /sim/{code} issuer; the code is opened by the handler, as
// discovery opens it, before anything is built from it.
export const Route = createFileRoute("/sim/$code/auth/introspect")({
  server: {
    handlers: {
      POST: ({ request, params }) =>
        serveIntrospectionNow(request, { kind: "sim", code: params.code }),
      ...methodPolicyHandlers({ declared: ["POST"], crossOrigin: INTROSPECT_CROSS_ORIGIN }),
    },
  },
});
