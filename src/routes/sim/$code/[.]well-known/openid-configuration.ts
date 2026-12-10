// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { serveDiscoveryNow } from "@/server/discovery/runtime";

// NOTE: SMART on openEHR, Service Discovery: the document under a /sim/{code} issuer; the code
// is validated and opened by the handler before anything is built from it.
export const Route = createFileRoute("/sim/$code/.well-known/openid-configuration")({
  server: {
    handlers: {
      GET: ({ params }) =>
        serveDiscoveryNow("openid-configuration", { kind: "sim", code: params.code }),
    },
  },
});
