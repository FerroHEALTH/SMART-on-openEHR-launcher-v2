// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { z } from "zod";
import { cdrChoiceSchema } from "../../lib/launch/options";
import type { CdrProblem } from "../../lib/pickers/types";
import { err, ok, type Result } from "../../lib/result";
import { cookieValue } from "../authorize/session";
import type { CdrClient } from "../cdr/client";
import type { CdrConfig } from "../cdr/config";
import type { Clock } from "../clock";
import type { LaunchFixture } from "../fixture/schema";
import type { SealingKeys } from "../keys/key-ring";
import {
  type BrowserRequestHeaders,
  type ClientAddress,
  fromLauncherPage,
} from "../remote-cdr/client-address";
import { credentialFor, type RemoteContext, remoteCdrConfig } from "../remote-cdr/context";
import { CREDENTIAL_COOKIE } from "../remote-cdr/credential";
import { resolveCdrChoice } from "../remote-cdr/descriptor";
import type { AddressLimiter } from "../remote-cdr/rate-limit";
import { REMOTE_PICKER_MAX_BYTES, remoteCdrClient, remoteFixture } from "./remote";

/** The remote CDR a picker read names: the descriptor and login kind of the launch form. */
export const pickerCdrSchema = z.object({
  cdr: cdrChoiceSchema.optional(),
});

/** What a picker reads with: the CDR client, the fixture view and, for a remote CDR, its config. */
export interface PickerSource {
  readonly client: CdrClient;
  readonly fixture: LaunchFixture;
  readonly remote: CdrConfig | undefined;
}

/** What choosing the CDR of a picker read needs from the server. */
export interface PickerSourceContext {
  readonly configured: () => Promise<CdrClient>;
  readonly fixture: () => Promise<LaunchFixture>;
  readonly remote: RemoteContext | undefined;
  readonly sealing: SealingKeys;
  readonly clock: Clock;
  /** The request's `Cookie` header, which carries the sealed login of a remote CDR (R1). */
  readonly cookieHeader: string | null;
  /** The request's origin headers and client key, checked before a remote CDR is read (S3). */
  readonly request: BrowserRequestHeaders & { readonly clientAddress: ClientAddress };
  /** The launcher's own origin. */
  readonly launcherOrigin: string;
  /** The limiter of remote picker reads per client address (SSRF R15). */
  readonly limiter: AddressLimiter;
  /** The limiter of configured-CDR picker reads per client address (#248). */
  readonly configuredLimiter: AddressLimiter;
}

/** Why a picker read was not run; a rate limit also says how many seconds to wait. */
export interface PickerSourceProblem extends CdrProblem {
  readonly retryAfterSeconds?: number;
}

function rateLimited(message: string, retryAfterSeconds: number): PickerSourceProblem {
  return { kind: "rate-limited", message, retryAfterSeconds };
}

/**
 * Returns the CDR a picker reads: the configured CDR, or the CDR the launch form names once its
 * sealed descriptor and the login sealed in this browser's cookie check out (docs/architecture.md
 * section 3.12, SSRF R1). Each read counts against its limiter per client address first.
 */
export async function pickerSource(
  input: z.output<typeof pickerCdrSchema>,
  context: PickerSourceContext,
): Promise<Result<PickerSource, PickerSourceProblem>> {
  const fixture = await context.fixture();
  const choice = input.cdr ?? { kind: "configured" as const };
  if (choice.kind === "configured") {
    // NOTE: no specification governs this: our own design (#248, R24); the CSRF check is no access
    // control, so a script can still make the launcher read its CDR, at most this often.
    const decision = context.configuredLimiter.take(context.request.clientAddress);
    if (!decision.ok) {
      return err(
        rateLimited(
          `Too many reads of the CDR from this address; try again in ${decision.retryAfterSeconds} s.`,
          decision.retryAfterSeconds,
        ),
      );
    }
    return ok({ client: await context.configured(), fixture, remote: undefined });
  }
  const problem = (message: string): Result<PickerSource, PickerSourceProblem> =>
    err({ kind: "remote-cdr", message });
  // NOTE: OWASP ASVS 5.0 3.5.1 (S3): a remote CDR is read for the launch form's own page only,
  // and at most REMOTE_CDR_REQUESTS_PER_MINUTE times a minute per client address.
  if (!fromLauncherPage(context.request, context.launcherOrigin)) {
    return problem("The CDR in the launch form is read for the launch form's own page only.");
  }
  const decision = context.limiter.take(context.request.clientAddress);
  if (!decision.ok) {
    return err(
      rateLimited(
        `Too many reads of the CDR in the launch form from this address; try again in ${decision.retryAfterSeconds} s (SSRF R15).`,
        decision.retryAfterSeconds,
      ),
    );
  }
  const target = await resolveCdrChoice(
    choice,
    context.remote?.mode ?? "off",
    context.sealing,
    context.clock,
  );
  if (!target.ok)
    return problem(`The CDR in the launch form cannot be read: ${target.error.description}.`);
  if (target.value.kind !== "remote" || context.remote === undefined) {
    return problem(
      "The CDR in the launch form cannot be read: this launcher offers no CDR of your own.",
    );
  }
  const descriptor = target.value.descriptor;
  const sealed =
    descriptor.auth === "none" ? undefined : cookieValue(context.cookieHeader, CREDENTIAL_COOKIE);
  const opened = await credentialFor(descriptor, sealed, context.remote, context.clock, {
    form: "cookie",
    sid: "any",
  });
  if (!opened.ok) {
    return problem(
      `The CDR in the launch form cannot be read: ${opened.error}; check the CDR again.`,
    );
  }
  const config = remoteCdrConfig(
    descriptor,
    opened.value,
    context.remote,
    { maxRequestBytes: 0 },
    REMOTE_PICKER_MAX_BYTES,
  );
  return ok({ client: remoteCdrClient(config), fixture: remoteFixture(fixture), remote: config });
}
