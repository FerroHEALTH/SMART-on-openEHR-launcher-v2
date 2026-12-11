// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { LaunchOptions } from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import { cdrTargetOf, credentialFor } from "../remote-cdr/context";
import { sealTokenCredential } from "../remote-cdr/credential";
import { oauthError, type TokenFailure } from "./errors";
import type { TokenContext } from "./token";

/**
 * Checks the CDR of a grant at the token endpoint and returns the sealed credential the new
 * tokens carry: none for the configured CDR or a CDR without one.
 *
 * A remote CDR while `REMOTE_CDR_MODE` is off, an expired check, or a sealed credential that is
 * missing, expired or not the one checked is `invalid_grant` (docs/architecture.md section 3.12,
 * SSRF R1; RFC 6749 §5.2).
 */
export async function grantCdr(
  options: LaunchOptions,
  sealed: string | undefined,
  context: TokenContext,
  source: { readonly from: "code" | "refresh"; readonly fam: string } | undefined,
): Promise<Result<string | undefined, TokenFailure>> {
  const target = await cdrTargetOf(options, context.remote, context.sealing, context.clock);
  if (!target.ok) return err(oauthError("invalid_grant", target.error.description));
  if (target.value.kind === "configured") {
    return sealed === undefined
      ? ok(undefined)
      : err(oauthError("invalid_grant", "the grant seals a CDR credential for the configured CDR"));
  }
  if (context.remote === undefined) {
    return err(oauthError("invalid_grant", "this launcher offers no CDR of your own"));
  }
  const sid = options.cdr.kind === "remote" ? options.cdr.sid : undefined;
  const opened = await credentialFor(
    target.value.descriptor,
    sealed,
    context.remote,
    context.clock,
    source?.from === "refresh" ? { form: "token", fam: source.fam } : { form: "cookie", sid },
  );
  if (!opened.ok) return err(oauthError("invalid_grant", opened.error));
  const keys = context.remote.credentialKeys;
  if (opened.value === undefined || keys === undefined || source === undefined) {
    return ok(undefined);
  }
  // NOTE: docs/architecture.md section 3.12 (S1): the tokens carry the credential re-sealed under
  // its own typ and bound to the token family, never the cookie's bytes.
  return ok(await sealTokenCredential(keys, opened.value, source.fam, context.clock));
}
