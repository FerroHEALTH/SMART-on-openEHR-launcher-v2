// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { ANY_ORIGIN, methodPolicyHandlers } from "@/server/http/method-policy";
import { jwksResponse } from "@/server/keys/jwks-response";
import { getKeyRing } from "@/server/keys/runtime";

// NOTE: SMART App Launch 2.2, Conformance ("jwks_uri") and Scopes and Launch Context ("Public
// Keys Published as Bare JWK Keys"); the request carries no input to validate.
export const Route = createFileRoute("/.well-known/jwks.json")({
  server: {
    handlers: {
      GET: async () => jwksResponse((await getKeyRing()).signing),
      ...methodPolicyHandlers({ declared: ["GET"], crossOrigin: ANY_ORIGIN }),
    },
  },
});
