// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { stepsPlaceholderResponse } from "@/server/authorize/response";
import { methodPolicyHandlers, SAME_ORIGIN } from "@/server/http/method-policy";

// TODO(#21): the simulated sign-in, consent and pickers; the placeholder reads no input.
export const Route = createFileRoute("/sim/$code/auth/steps")({
  server: {
    handlers: {
      GET: () => stepsPlaceholderResponse(),
      ...methodPolicyHandlers({ declared: ["GET"], crossOrigin: SAME_ORIGIN }),
    },
  },
});
