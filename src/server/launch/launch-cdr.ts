// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { LaunchCdr, LaunchCdrInput } from "../../lib/launch/launch-cdr";
import { type CdrChoice, cdrChoiceSchema } from "../../lib/launch/options";
import type { Clock } from "../clock";
import type { LauncherOrigin } from "../config/origin";
import { plainIssuer } from "../discovery/issuer";
import type { SealingKeys } from "../keys/key-ring";
import type { RemoteCdrMode } from "../remote-cdr/config";
import { resolveCdrChoice } from "../remote-cdr/descriptor";
import { decodeOptionsCode } from "./codec";

/** What {@link describeLaunchCdr} needs from the server. */
export interface LaunchCdrContext {
  readonly origin: LauncherOrigin;
  readonly sealing: SealingKeys;
  readonly clock: Clock;
  readonly mode: RemoteCdrMode;
}

/** Returns the CDR choice the launch options under `iss` name, or why there is none. */
async function issuerChoice(
  iss: string,
  context: LaunchCdrContext,
): Promise<{ ok: true; choice: CdrChoice } | { ok: false; reason: string }> {
  const plain = plainIssuer(context.origin);
  if (iss === plain) return { ok: true, choice: { kind: "configured" } };
  const prefix = `${plain}/sim/`;
  if (!iss.startsWith(prefix)) {
    return { ok: false, reason: "the iss is not an issuer of this launcher" };
  }
  const decoded = await decodeOptionsCode(context.sealing, iss.slice(prefix.length), context.clock);
  return decoded.ok
    ? { ok: true, choice: decoded.value.cdr }
    : { ok: false, reason: `the iss is refused: ${decoded.error.description}` };
}

/**
 * Returns the CDR the proxy forwards a launch's calls to, by the rule the proxy follows: the CDR
 * a `/sim/{code}` issuer names, else the CDR the access token names, else the configured CDR
 * (docs/architecture.md section 3.12). It reads no CDR.
 */
export async function describeLaunchCdr(
  input: LaunchCdrInput,
  context: LaunchCdrContext,
): Promise<LaunchCdr> {
  const issuer = await issuerChoice(input.iss, context);
  if (!issuer.ok) return { kind: "unknown", reason: issuer.reason };
  const token =
    input.cdrChoice === undefined
      ? undefined
      : cdrChoiceSchema.safeParse({ kind: "remote", ...input.cdrChoice });
  if (token !== undefined && !token.success) {
    return { kind: "unknown", reason: "the access token's cdr_choice does not parse" };
  }
  const choice = issuer.choice.kind === "remote" ? issuer.choice : (token?.data ?? issuer.choice);
  const target = await resolveCdrChoice(choice, context.mode, context.sealing, context.clock);
  if (!target.ok) return { kind: "unknown", reason: target.error.description };
  return target.value.kind === "configured"
    ? { kind: "configured" }
    : { kind: "remote", host: new URL(target.value.descriptor.url).host };
}
