// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";

/** The most characters of an access token the server reads to name a launch's CDR. */
export const LAUNCH_CDR_TOKEN_MAX = 16_384;

/**
 * What the server reads to name a launch's CDR: its `iss` and its access token, which the server
 * verifies as the proxy does before it reads the token's `cdr_choice`.
 */
export const launchCdrInputSchema = z.object({
  iss: z.string().max(8192, "must be at most 8192 characters"),
  accessToken: z
    .string()
    .min(1, "is empty")
    .max(LAUNCH_CDR_TOKEN_MAX, `must be at most ${LAUNCH_CDR_TOKEN_MAX} characters`),
});

/** The input that names a launch's CDR. */
export type LaunchCdrInput = z.output<typeof launchCdrInputSchema>;

/**
 * The CDR the proxy forwards a launch's calls to: the configured CDR, a CDR the developer named
 * by its host, or why the launcher cannot tell.
 */
export type LaunchCdr =
  | { readonly kind: "configured" }
  | { readonly kind: "remote"; readonly host: string }
  | { readonly kind: "unknown"; readonly reason: string };

/** Returns how a sentence names a launch's CDR after "to", as the sample app says it. */
export function launchCdrText(cdr: LaunchCdr | undefined): string {
  if (cdr === undefined) return "the CDR this launch uses";
  switch (cdr.kind) {
    case "configured":
      return "the CDR configured for this launcher";
    case "remote":
      return `the CDR you named, at ${cdr.host}`;
    case "unknown":
      return `the CDR this launch uses (the launcher cannot tell which: ${cdr.reason})`;
    default: {
      const unreachable: never = cdr;
      return unreachable;
    }
  }
}
