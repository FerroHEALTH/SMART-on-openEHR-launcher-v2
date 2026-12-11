// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { Agent } from "node:https";
import { z } from "zod";
import type { Clock } from "../clock";
import type { LauncherOrigin } from "../config/origin";
import type { SealingKeys } from "../keys/key-ring";
import {
  type CompatibilityFailure,
  type CompatibilityReport,
  runCompatibilityCheck,
} from "./check";
import type { ClientAddress } from "./client-address";
import type { RemoteCdrConfig } from "./config";
import {
  CREDENTIAL_COOKIE,
  CREDENTIAL_LIFETIME_SECONDS,
  cdrCredentialOf,
  remoteCredentialSchema,
  sealCredential,
} from "./credential";
import { sealDescriptor } from "./descriptor";
import type { SocketBudget } from "./network";
import type { AddressLimiter } from "./rate-limit";
import { parseRemoteCdrUrl, type UrlPolicy, type UrlRule } from "./url";

/** The body of `POST /remote-cdr/check`, as the launch form posts it. */
export const checkRequestSchema = z.strictObject({
  baseUrl: z.string().max(2048),
  credential: remoteCredentialSchema,
});

/**
 * The JSON answer of the check endpoint.
 *
 * - `passed`: the CDR passed; `descriptor` goes into the launch options, the report is shown.
 * - `failed`: the CDR failed a step of R5, named in `description`.
 * - `refused`: the input broke a rule (an SSRF rule, the credential fields or the mode).
 */
export type CheckAnswer =
  | {
      readonly outcome: "passed";
      readonly descriptor: string;
      readonly auth: "none" | "basic" | "bearer";
      readonly report: CompatibilityReport;
    }
  | {
      readonly outcome: "failed";
      readonly step: CompatibilityFailure["step"];
      readonly description: string;
    }
  | {
      readonly outcome: "refused";
      readonly rule: UrlRule | "input" | "mode";
      readonly description: string;
    };

/** What the check endpoint needs from the server. */
export interface CheckContext {
  readonly origin: LauncherOrigin;
  readonly remote: RemoteCdrConfig;
  readonly sealing: SealingKeys;
  readonly clock: Clock;
  readonly policy: UrlPolicy;
  readonly agent: Agent;
  readonly limiter: AddressLimiter;
  /** The shares of the remote CDR connections (#171). */
  readonly budget: SocketBudget;
}

/** One answer of the check: its HTTP status, its JSON body and the cookie to set, if any. */
export interface CheckOutcome {
  readonly status: number;
  readonly body: CheckAnswer | { readonly error_description: string };
  readonly setCookie?: string;
  readonly retryAfterSeconds?: number;
}

/** What the server knows of the request beside its body. */
export interface CheckRequestMeta {
  /** The `Origin` header, or `undefined` when the browser sent none. */
  readonly origin: string | undefined;
  /** The client address, which the limiter keys by its /64 and its /48 (SSRF R15, #171). */
  readonly clientAddress: ClientAddress;
}

function refused(rule: UrlRule | "input" | "mode", description: string): CheckOutcome {
  return { status: 400, body: { outcome: "refused", rule, description } };
}

/**
 * Runs the check the launch form asks for: applies the SSRF URL rules to the CDR base URL, runs
 * the compatibility check of R5 with the credential, and on success seals the descriptor and the
 * credential cookie `__Host-cdr` (docs/architecture.md section 3.12).
 *
 * With `REMOTE_CDR_MODE=off` it answers 404 (SSRF R1). A request from another origin is 403, and
 * a check over the per-minute limit of one client address is 429 (SSRF R15). No answer repeats
 * the credential.
 */
export async function runCheckRequest(
  input: z.output<typeof checkRequestSchema>,
  meta: CheckRequestMeta,
  context: CheckContext,
): Promise<CheckOutcome> {
  const { remote } = context;
  if (remote.mode === "off") {
    return { status: 404, body: { error_description: "this launcher offers no CDR of your own" } };
  }
  // NOTE: OWASP ASVS 5.0 3.5.1 (CSRF): the form posts from the launcher's own origin only.
  if (meta.origin !== context.origin) {
    return {
      status: 403,
      body: { error_description: "the check accepts requests from the launch form only" },
    };
  }
  const decision = context.limiter.take(meta.clientAddress);
  if (!decision.ok) {
    return {
      status: 429,
      body: {
        error_description: `too many CDR checks from this address: at most ${remote.checksPerMinute} a minute (SSRF R15)`,
      },
      retryAfterSeconds: decision.retryAfterSeconds,
    };
  }
  const { credential } = input;
  if (
    credential.kind !== "none" &&
    (remote.mode !== "session" || remote.credentialKeys === undefined)
  ) {
    return refused(
      "mode",
      "this launcher reaches CDRs without a credential only (REMOTE_CDR_MODE is open)",
    );
  }
  const url = parseRemoteCdrUrl(input.baseUrl.trim(), context.policy);
  if (!url.ok) return refused(url.error.rule, url.error.description);
  const checked = await runCompatibilityCheck(
    url.value,
    cdrCredentialOf(credential),
    context.agent,
    () => context.budget.admit(meta.clientAddress, new URL(url.value).hostname),
  );
  if (!checked.ok) return { status: 200, body: { outcome: "failed", ...checked.error } };
  const keys = remote.credentialKeys;
  const sealed =
    credential.kind === "none" || keys === undefined
      ? undefined
      : await sealCredential(keys, url.value, credential, context.clock);
  const descriptor = await sealDescriptor(
    context.sealing,
    {
      url: url.value,
      version: checked.value.version,
      auth: credential.kind,
      fp: sealed?.fp,
    },
    context.clock,
  );
  // NOTE: draft-ietf-httpbis-rfc6265bis, "__Host-" prefix and SameSite; Lax lets the cookie ride
  // the app's cross-site navigation to authorize, which reads it with the sid the code seals (B1).
  const setCookie =
    sealed === undefined
      ? `${CREDENTIAL_COOKIE}=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax`
      : `${CREDENTIAL_COOKIE}=${sealed.token}; Path=/; Max-Age=${CREDENTIAL_LIFETIME_SECONDS}; Secure; HttpOnly; SameSite=Lax`;
  return {
    status: 200,
    body: { outcome: "passed", descriptor, auth: credential.kind, report: checked.value },
    setCookie,
  };
}
