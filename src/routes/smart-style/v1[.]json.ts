// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { smartStyleResponse } from "@/server/style/smart-style";

// NOTE: SMART App Launch 2.2, "SMART App Styling": the URL the token response names as
// smart_style_url serves the SMART Style JSON object; the route reads no input.
export const Route = createFileRoute("/smart-style/v1.json")({
  server: {
    handlers: {
      GET: () => smartStyleResponse(),
    },
  },
});
