// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { tokenPreflightResponse } from "@/server/token/response";
import { serveTokenNow } from "@/server/token/runtime";

// NOTE: SMART App Launch 2.2, "Obtain access token": a POST of a form; every parameter is parsed
// by the handler before anything is built from it, and any other method is a 405.
export const Route = createFileRoute("/auth/token")({
  server: {
    handlers: {
      POST: ({ request }) => serveTokenNow(request, { kind: "plain" }),
      GET: ({ request }) => serveTokenNow(request, { kind: "plain" }),
      OPTIONS: () => tokenPreflightResponse(),
    },
  },
});
