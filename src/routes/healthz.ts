// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { getLauncherOrigin } from "@/server/config/runtime";
import { healthResponse } from "@/server/health/health-response";
import { getKeyRing } from "@/server/keys/runtime";

// NOTE: no specification governs this: our own design; healthy means the origin and the keys
// loaded, and the request carries no input to validate.
export const Route = createFileRoute("/healthz")({
  server: {
    handlers: {
      GET: async () => {
        getLauncherOrigin();
        await getKeyRing();
        return healthResponse();
      },
    },
  },
});
