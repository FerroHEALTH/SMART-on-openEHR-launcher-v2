// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { stackUp } from "../../scripts/integration/stack";

/** Starts the integration stack, unless `INTEGRATION_STACK=external` says it is up already. */
export default function globalSetup(): void {
  if (process.env["INTEGRATION_STACK"] === "external") return;
  stackUp();
}
