// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import type { LauncherOrigin } from "../config/origin";
import { openehrRestBase, plainIssuer } from "../discovery/issuer";

/** The launcher's own URLs an app is configured with, under its plain issuer. */
export interface LauncherEndpoints {
  /** The plain issuer, the launcher's origin. */
  readonly issuer: string;
  /** The SMART configuration document (SMART App Launch 2.2, Conformance). */
  readonly discoveryUrl: string;
  /** The proxy's base, the discovery document's `services["org.openehr.rest"].baseUrl`. */
  readonly proxyBaseUrl: string;
}

/** Returns the issuer, discovery URL and proxy base URL under the launcher's plain issuer. */
export function launcherEndpoints(origin: LauncherOrigin): LauncherEndpoints {
  const issuer = plainIssuer(origin);
  return {
    issuer,
    discoveryUrl: `${issuer}/.well-known/smart-configuration`,
    proxyBaseUrl: openehrRestBase(issuer),
  };
}
