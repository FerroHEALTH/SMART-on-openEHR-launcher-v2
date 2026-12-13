// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { LaunchCdr, LaunchCdrInput } from "../../lib/launch/launch-cdr";
import { type DiscoveryContext, type IssuerPath, resolveIssuerOptions } from "../discovery/handler";
import { plainIssuer } from "../discovery/issuer";
import type { SigningKeys } from "../keys/key-ring";
import { checkTokenCdr } from "../proxy/cdr-target";
import { verifyProxyToken } from "../proxy/token";
import type { ClientAddress } from "../remote-cdr/client-address";
import type { AddressLimiter } from "../remote-cdr/rate-limit";
import type { SpentIdStore } from "../spent-ids";

/** What {@link describeLaunchCdr} needs from the server: the proxy's keys, clock and spent ids. */
export interface LaunchCdrContext extends DiscoveryContext {
  readonly signing: SigningKeys;
  readonly spent: SpentIdStore;
  /** The limiter of configured-CDR picker reads, which this read counts against (R24). */
  readonly limiter: AddressLimiter;
  /** The client address of the request this context serves. */
  readonly client: ClientAddress;
}

/** The answer of {@link describeLaunchCdr}: the CDR, or 429 with the seconds to wait. */
export type LaunchCdrAnswer =
  | { readonly status: 200; readonly cdr: LaunchCdr }
  | {
      readonly status: 429;
      readonly retryAfterSeconds: number;
      readonly cdr: Extract<LaunchCdr, { kind: "unknown" }>;
    };

function unknown(reason: string): LaunchCdr {
  return { kind: "unknown", reason };
}

/** Returns the issuer path `iss` names under this launcher's origin, or `undefined`. */
function issuerPathOf(iss: string, context: LaunchCdrContext): IssuerPath | undefined {
  const plain = plainIssuer(context.origin);
  if (iss === plain) return { kind: "plain" };
  const prefix = `${plain}/sim/`;
  return iss.startsWith(prefix) ? { kind: "sim", code: iss.slice(prefix.length) } : undefined;
}

async function verifiedLaunchCdr(
  input: LaunchCdrInput,
  context: LaunchCdrContext,
): Promise<LaunchCdr> {
  const path = issuerPathOf(input.iss, context);
  if (path === undefined) return unknown("the iss is not an issuer of this launcher");
  const resolved = await resolveIssuerOptions(path, context);
  if (!resolved.ok) return unknown(`the iss is refused: ${resolved.error.message}`);
  const { issuer, options } = resolved.value;
  // NOTE: ASVS 5.0 9.1.1: the proxy's own check (signature, typ, iss, aud, exp, revoked family),
  // so the claims are read only once verified and the answer never names a CDR the proxy refuses.
  const token = await verifyProxyToken(
    input.accessToken,
    issuer,
    context.signing,
    context.clock,
    context.spent,
  );
  if (!token.ok) return unknown(`the proxy refuses the access token: ${token.error.description}`);
  // NOTE: no specification governs this: our own design; a simulated invalid_token is left out,
  // because the launch options chose it and the CDR of the launch is still the one named here.
  const cdr = await checkTokenCdr(path, options, token.value, context);
  if (!cdr.ok) return unknown(`the proxy refuses the access token: ${cdr.error.description}`);
  const { target } = cdr.value;
  return target.kind === "configured"
    ? { kind: "configured" }
    : { kind: "remote", host: new URL(target.descriptor.url).host };
}

/**
 * Returns the CDR the proxy forwards a launch's calls to, by the proxy's own checks: it verifies
 * the access token as the proxy of `iss` does and reads `cdr_choice` only from the verified
 * claims (docs/architecture.md sections 3.10 and 3.12, R21). It reads no CDR.
 *
 * Wherever the proxy would answer `invalid_token`, the answer is `unknown` with the reason. Each
 * call counts against `context.limiter` per client address; past it the answer is 429.
 */
export async function describeLaunchCdr(
  input: LaunchCdrInput,
  context: LaunchCdrContext,
): Promise<LaunchCdrAnswer> {
  // NOTE: ASVS 5.0 2.4.1: each call verifies a token and may open sealed artefacts, so it counts
  // against the configured-CDR picker limit of its client address (R24).
  const decision = context.limiter.take(context.client);
  if (!decision.ok) {
    return {
      status: 429,
      retryAfterSeconds: decision.retryAfterSeconds,
      cdr: {
        kind: "unknown",
        reason: `too many reads from this address; try again in ${decision.retryAfterSeconds} s`,
      },
    };
  }
  return { status: 200, cdr: await verifiedLaunchCdr(input, context) };
}
