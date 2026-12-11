// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { getBuildInfo } from "@/server/build-info/runtime";
import { versionResponse } from "@/server/build-info/version-response";
import { methodPolicyHandlers, SAME_ORIGIN } from "@/server/http/method-policy";

// NOTE: no specification governs this: our own design; the deploy lane reads the served build
// here, and the request carries no input to validate.
export const Route = createFileRoute("/version")({
  server: {
    handlers: {
      GET: () => versionResponse(getBuildInfo()),
      ...methodPolicyHandlers({ declared: ["GET"], crossOrigin: SAME_ORIGIN }),
    },
  },
});
