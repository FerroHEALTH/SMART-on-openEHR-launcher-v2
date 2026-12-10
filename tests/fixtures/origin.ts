// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type LauncherOrigin, parseLauncherOrigin } from "../../src/server/config/origin";

/** Parses an origin for a test, failing the test when it is refused. */
export function testOrigin(value = "https://launch.ferrohealth.eu"): LauncherOrigin {
  const parsed = parseLauncherOrigin({ LAUNCHER_ORIGIN: value });
  if (!parsed.ok) {
    throw new Error(`test origin refused: ${parsed.error.kind}`);
  }
  return parsed.value;
}
