// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { Agent } from "node:https";
import type { LaunchOptions } from "../../lib/launch/options";
import type { Result } from "../../lib/result";
import { err, ok } from "../../lib/result";
import type { CdrConfig } from "../cdr/config";
import type { Clock } from "../clock";
import type { SealingKeys } from "../keys/key-ring";
import type { ClientAddress } from "./client-address";
import type { RemoteCdrMode } from "./config";
import {
  cdrCredentialOf,
  checkIdMatches,
  type OpenedCredential,
  openCredential,
} from "./credential";
import {
  type CdrChoiceProblem,
  type CdrDescriptor,
  type CdrTarget,
  resolveCdrChoice,
} from "./descriptor";
import { REMOTE_LIMITS, type SocketBudget } from "./network";
import type { AddressLimiter, RateLimiter } from "./rate-limit";
import { hostOf } from "./url";

/**
 * What the authorization server and the proxy need to serve a CDR the developer named. Absent
 * means `REMOTE_CDR_MODE=off`, so a launch that names a remote CDR is refused (SSRF R1).
 */
export interface RemoteContext {
  readonly mode: RemoteCdrMode;
  /** The secret-grade key of the credential cookie and its claim (R3). */
  readonly credentialKeys: SealingKeys | undefined;
  /** The guarded agent of every remote connection. */
  readonly agent: Agent;
  readonly maxResponseBytes: number;
  /** Proxy calls per remote CDR origin per minute, which protects the CDR (SSRF R15, #171). */
  readonly limiter: RateLimiter;
  /** Proxy calls per client per remote CDR origin per minute, its share of the origin's (#171). */
  readonly clientLimiter: AddressLimiter;
  /** The shares of the remote CDR connections (#171). */
  readonly budget: SocketBudget;
  /** The client address of the request this context serves (SSRF R15, S2). */
  readonly client: ClientAddress;
}

/** Resolves the CDR a launch's options name, with the mode of `remote` (off when absent). */
export function cdrTargetOf(
  options: LaunchOptions,
  remote: RemoteContext | undefined,
  sealing: SealingKeys,
  clock: Clock,
): Promise<Result<CdrTarget, CdrChoiceProblem>> {
  return resolveCdrChoice(options.cdr, remote?.mode ?? "off", sealing, clock);
}

/**
 * How a sealed credential must be bound to be accepted.
 *
 * - `cookie`: the browser's cookie; `sid` `"any"` takes any session (the check, the pickers, the
 *   encoder), else the cookie's session must be the one the options code sealed (B1).
 * - `token`: the claim of an access or refresh token, bound to the token family `fam` (S1).
 */
export type CredentialBinding =
  | { readonly form: "cookie"; readonly sid: "any" | string | undefined }
  | { readonly form: "token"; readonly fam: string | undefined };

/**
 * Opens the sealed credential a launch of `descriptor` carries and checks that it is the one the
 * compatibility check passed: same base URL, the check id the descriptor names, and bound as `binding` asks
 * (docs/architecture.md 3.12).
 *
 * A descriptor without a credential takes none, and a sealed credential beside it is refused.
 */
export async function credentialFor(
  descriptor: CdrDescriptor,
  sealed: string | undefined,
  remote: RemoteContext,
  clock: Clock,
  binding: CredentialBinding,
): Promise<Result<OpenedCredential | undefined, string>> {
  if (descriptor.auth === "none") {
    return sealed === undefined
      ? ok(undefined)
      : err("a CDR credential is sealed for a CDR that takes none");
  }
  if (sealed === undefined) return err("no CDR credential is sealed for the CDR of the launch");
  const keys = remote.credentialKeys;
  if (keys === undefined || remote.mode !== "session") {
    return err("this launcher holds no CDR credential (REMOTE_CDR_MODE is not session)");
  }
  const opened = await openCredential(keys, sealed, clock, binding.form);
  if (!opened.ok) return opened;
  const { url, credential } = opened.value;
  const fp = descriptor.fp;
  if (
    url !== descriptor.url ||
    credential.kind !== descriptor.auth ||
    fp === undefined ||
    !checkIdMatches(fp, opened.value.cid)
  ) {
    return err("the CDR credential is not the one the compatibility check of the launch passed");
  }
  if (
    binding.form === "cookie" &&
    binding.sid !== "any" &&
    (binding.sid === undefined || binding.sid !== opened.value.sid)
  ) {
    // NOTE: docs/architecture.md section 3.12 (B1): an options code names the browser session that
    // encoded it, so a code made elsewhere cannot spend this browser's credential.
    return err(
      "the CDR credential of this browser is not the one the launch was encoded with; encode the launch in the launch form of this browser",
    );
  }
  if (binding.form === "token" && (binding.fam === undefined || binding.fam !== opened.value.fam)) {
    return err("the CDR credential of the token belongs to another grant");
  }
  return ok(opened.value);
}

/**
 * Builds the CDR configuration the proxy forwards to for a remote CDR: its base URL, the
 * developer's credential, the time limits of SSRF R12, the response cap of R13 and the guarded
 * agent. The rest of the pipeline is the configured CDR's.
 */
export function remoteCdrConfig(
  descriptor: CdrDescriptor,
  opened: OpenedCredential | undefined,
  remote: RemoteContext,
  configured: Pick<CdrConfig, "maxRequestBytes">,
  maxResponseBytes: number = remote.maxResponseBytes,
): CdrConfig {
  return {
    baseUrl: descriptor.url,
    credential: opened === undefined ? null : cdrCredentialOf(opened.credential),
    connectTimeoutMs: REMOTE_LIMITS.connectTimeoutMs,
    headersTimeoutMs: REMOTE_LIMITS.headersTimeoutMs,
    requestTimeoutMs: REMOTE_LIMITS.requestTimeoutMs,
    publicBaseUrl: null,
    maxResponseBytes,
    maxRequestBytes: configured.maxRequestBytes,
    // NOTE: ITS-REST 1.1.0 defines both; a remote CDR that lacks one answers 404 or 501 itself.
    adl2Templates: true,
    storedQueries: true,
    label: `the CDR at ${hostOf(descriptor.url)}`,
    agent: remote.agent,
    itsRestVersion: descriptor.version,
    admit: () => remote.budget.admit(remote.client, new URL(descriptor.url).hostname),
  };
}
