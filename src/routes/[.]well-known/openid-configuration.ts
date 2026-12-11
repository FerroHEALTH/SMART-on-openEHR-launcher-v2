// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { serveDiscoveryNow } from "@/server/discovery/runtime";
import { ANY_ORIGIN, methodPolicyHandlers } from "@/server/http/method-policy";

// NOTE: SMART on openEHR, Service Discovery, and OpenID Connect Discovery 1.0 §4: the document
// under the plain issuer; the request carries no input to validate.
export const Route = createFileRoute("/.well-known/openid-configuration")({
  server: {
    handlers: {
      GET: () => serveDiscoveryNow("openid-configuration", { kind: "plain" }),
      ...methodPolicyHandlers({ declared: ["GET"], crossOrigin: ANY_ORIGIN }),
    },
  },
});
