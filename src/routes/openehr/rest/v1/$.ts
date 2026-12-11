// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { refuseProxyMethodNow, serveProxyNow } from "@/server/proxy/runtime";

const serve = ({ request }: { readonly request: Request }) =>
  serveProxyNow(request, { kind: "plain" });

// NOTE: SMART on openEHR, Service Discovery: the org.openehr.rest base; the handler parses the
// path, the methods per ITS-REST resource and the token before anything is forwarded.
export const Route = createFileRoute("/openehr/rest/v1/$")({
  server: {
    handlers: {
      GET: serve,
      POST: serve,
      PUT: serve,
      DELETE: serve,
      OPTIONS: serve,
      ANY: ({ request }) => refuseProxyMethodNow(request, { kind: "plain" }),
    },
  },
});
