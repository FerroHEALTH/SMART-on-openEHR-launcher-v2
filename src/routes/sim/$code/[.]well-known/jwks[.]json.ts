// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { serveSimKeySetNow } from "@/server/discovery/runtime";
import { ANY_ORIGIN, methodPolicyHandlers } from "@/server/http/method-policy";

// NOTE: SMART App Launch 2.2, Conformance ("jwks_uri"): the key set under a /sim/{code} issuer,
// where its discovery document points; the handler validates and opens the code first.
export const Route = createFileRoute("/sim/$code/.well-known/jwks.json")({
  server: {
    handlers: {
      GET: ({ params }) => serveSimKeySetNow(params.code),
      ...methodPolicyHandlers({ declared: ["GET"], crossOrigin: ANY_ORIGIN }),
    },
  },
});
