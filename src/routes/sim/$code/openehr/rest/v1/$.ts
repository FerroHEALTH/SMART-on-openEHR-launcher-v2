// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { refuseProxyMethodNow, serveProxyNow } from "@/server/proxy/runtime";

// NOTE: SMART on openEHR, Service Discovery, under a /sim/{code} issuer; the handler opens the
// code, as discovery does, before it checks the token.
export const Route = createFileRoute("/sim/$code/openehr/rest/v1/$")({
  server: {
    handlers: {
      GET: ({ request, params }) => serveProxyNow(request, { kind: "sim", code: params.code }),
      POST: ({ request, params }) => serveProxyNow(request, { kind: "sim", code: params.code }),
      PUT: ({ request, params }) => serveProxyNow(request, { kind: "sim", code: params.code }),
      DELETE: ({ request, params }) => serveProxyNow(request, { kind: "sim", code: params.code }),
      OPTIONS: ({ request, params }) => serveProxyNow(request, { kind: "sim", code: params.code }),
      ANY: ({ request }) => refuseProxyMethodNow(request, "from-url"),
    },
  },
});
