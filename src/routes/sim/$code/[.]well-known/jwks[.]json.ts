// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { serveSimKeySetNow } from "@/server/discovery/runtime";

// NOTE: SMART App Launch 2.2, Conformance ("jwks_uri"): the key set under a /sim/{code} issuer,
// where its discovery document points; the handler validates and opens the code first.
export const Route = createFileRoute("/sim/$code/.well-known/jwks.json")({
  server: {
    handlers: {
      GET: ({ params }) => serveSimKeySetNow(params.code),
    },
  },
});
