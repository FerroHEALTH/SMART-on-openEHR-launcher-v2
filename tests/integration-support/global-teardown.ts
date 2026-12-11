// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { stackDown } from "../../scripts/integration/stack";

/** Removes the integration stack the global setup started, unless it is to be kept. */
export default function globalTeardown(): void {
  if (process.env["INTEGRATION_STACK"] === "external") return;
  if (process.env["INTEGRATION_KEEP_STACK"] === "1") return;
  stackDown();
}
