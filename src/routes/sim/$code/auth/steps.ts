// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { createFileRoute } from "@tanstack/react-router";
import { stepsPlaceholderResponse } from "@/server/authorize/response";

// TODO(#21): the simulated sign-in, consent and pickers; the placeholder reads no input.
export const Route = createFileRoute("/sim/$code/auth/steps")({
  server: { handlers: { GET: () => stepsPlaceholderResponse() } },
});
