// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { LaunchOptions } from "./options";
import { launchOptionsSchema } from "./options";

/**
 * The options of a standalone launch at the plain issuer, where no options code chooses them:
 * an open client, every screen shown, PKCE `S256` for every client, the configured CDR.
 *
 * No specification governs the defaults: our own design.
 */
export const DEFAULT_STANDALONE_OPTIONS: LaunchOptions = launchOptionsSchema.parse({
  launchType: "standalone",
  cdr: { kind: "configured" },
  client: { mode: "open" },
  ehrIds: [],
  userType: "practitioner",
  practitionerIds: [],
  skipLogin: false,
  skipConsent: false,
  pkce: "s256-required",
});
