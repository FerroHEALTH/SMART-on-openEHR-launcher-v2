// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { serveDiscoveryNow } from "@/server/discovery/runtime";

// NOTE: SMART on openEHR, Service Discovery, and OpenID Connect Discovery 1.0 §4: the document
// under the plain issuer; the request carries no input to validate.
export const Route = createFileRoute("/.well-known/smart-configuration")({
  server: {
    handlers: {
      GET: () => serveDiscoveryNow("smart-configuration", { kind: "plain" }),
    },
  },
});
