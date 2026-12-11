// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { methodPolicyHandlers } from "@/server/http/method-policy";
import { INTROSPECT_CROSS_ORIGIN } from "@/server/introspect/response";
import { serveIntrospectionNow } from "@/server/introspect/runtime";

// NOTE: RFC 7662 §2.1: POST with a form body; the handler parses the form and the caller's
// credential before anything is built from them; the method policy refuses any other method.
export const Route = createFileRoute("/auth/introspect")({
  server: {
    handlers: {
      POST: ({ request }) => serveIntrospectionNow(request, { kind: "plain" }),
      ...methodPolicyHandlers({ declared: ["POST"], crossOrigin: INTROSPECT_CROSS_ORIGIN }),
    },
  },
});
