// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { err, ok, type Result } from "../../lib/result";
import type { CdrConfig } from "../cdr/config";
import { type DiscoveryContext, type IssuerPath, resolveIssuerOptions } from "../discovery/handler";
import { credentialFor, type RemoteContext, remoteCdrConfig } from "../remote-cdr/context";
import type { CdrTarget } from "../remote-cdr/descriptor";
import { hostOf } from "../remote-cdr/url";
import type { EndpointFlags } from "./endpoints";
import type { ProxyFailure } from "./errors";
import type { ProxyToken } from "./token";

/** What choosing the CDR of a proxy request needs from the server. */
export interface CdrContext extends DiscoveryContext {
  readonly cdr: CdrConfig;
  readonly remote?: RemoteContext | undefined;
}

/**
 * Returns the CDR a verified token's request goes to: the configured CDR, or the CDR the launch
 * named with the credential sealed in the token, within the per-origin rate limit (SSRF R15, #171).
 *
 * A remote CDR while `REMOTE_CDR_MODE` is off, an expired check or a credential that is not the
 * one checked is 401 `invalid_token` (SSRF R1; RFC 6750 §3.1).
 */
export async function cdrOf(
  target: CdrTarget,
  token: ProxyToken,
  context: CdrContext,
): Promise<Result<CdrConfig, ProxyFailure>> {
  if (target.kind === "configured") {
    return token.cdr === undefined
      ? ok(context.cdr)
      : err({
          kind: "invalid_token",
          description:
            "the access token seals a CDR credential, but its issuer names the configured CDR",
        });
  }
  const remote = context.remote;
  if (remote === undefined) {
    return err({ kind: "invalid_token", description: "this launcher offers no CDR of your own" });
  }
  const opened = await credentialFor(target.descriptor, token.cdr, remote, context.clock, {
    form: "token",
    fam: token.fam,
  });
  if (!opened.ok) return err({ kind: "invalid_token", description: opened.error });
  // NOTE: no specification governs this: our own design (#171, R23); the client's share of the
  // origin first, so one client cannot spend the origin's limit that protects the CDR.
  const origin = limitOriginOf(target.descriptor.url);
  const share = remote.clientLimiter.take(remote.client, origin);
  if (!share.ok) {
    return err({
      kind: "too-many-requests",
      description: `your client is over its share of calls per minute to ${hostOf(target.descriptor.url)} through this launcher (SSRF R15); retry later`,
      retryAfterSeconds: share.retryAfterSeconds,
    });
  }
  const decision = remote.limiter.take(origin);
  if (!decision.ok) {
    remote.clientLimiter.giveBack(remote.client, origin);
    return err({
      kind: "too-many-requests",
      description: `${hostOf(target.descriptor.url)} is over its calls per minute through this launcher (SSRF R15); retry later`,
      retryAfterSeconds: decision.retryAfterSeconds,
    });
  }
  return ok(remoteCdrConfig(target.descriptor, opened.value, remote, context.cdr));
}

/**
 * Returns the origin a remote CDR URL counts under: scheme, host without a trailing dot, and port,
 * so `cdr.example.org.` and `cdr.example.org` share one limit (#171).
 */
export function limitOriginOf(url: string): string {
  const parsed = new URL(url);
  const host = parsed.hostname.replace(/\.$/, "");
  return `${parsed.protocol}//${host}${parsed.port === "" ? "" : `:${parsed.port}`}`;
}

/**
 * Returns the endpoint set of the CDR an issuer names: the configured CDR's flags, or every
 * ITS-REST 1.1.0 endpoint for a CDR the developer named, which answers for itself.
 */
export async function routeFlags(
  issuerPath: IssuerPath,
  context: CdrContext,
): Promise<EndpointFlags> {
  if (issuerPath.kind === "plain") return context.cdr;
  const resolved = await resolveIssuerOptions(issuerPath, context);
  return resolved.ok && resolved.value.options.cdr.kind === "remote"
    ? { adl2Templates: true, storedQueries: true }
    : context.cdr;
}
