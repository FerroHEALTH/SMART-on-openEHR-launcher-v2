// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { REMOTE_CDR_AUTH_KINDS } from "./options";

/** The access token's `cdr_choice` claim: the CDR an EHR launch on the plain issuer names. */
export const tokenCdrChoiceSchema = z.strictObject({
  auth: z.enum(REMOTE_CDR_AUTH_KINDS),
  descriptor: z.string().max(8192, "must be at most 8192 characters"),
});

/** What the server reads to name a launch's CDR: its `iss` and its token's `cdr_choice`. */
export const launchCdrInputSchema = z.object({
  iss: z.string().max(8192, "must be at most 8192 characters"),
  cdrChoice: tokenCdrChoiceSchema.optional(),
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
