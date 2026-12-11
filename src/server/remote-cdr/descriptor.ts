// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { z } from "zod";
import type { CdrChoice } from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import type { Clock } from "../clock";
import { ArtefactError } from "../jose/artefact-error";
import { seal, unseal } from "../jose/seal";
import type { SealingKeys } from "../keys/key-ring";
import type { RemoteCdrMode } from "./config";
import type { RemoteAuthKind } from "./credential";
import type { RemoteCdrUrl } from "./url";

/** The ITS-REST releases a remote CDR may report (R5; the set is our own design). */
export const SUPPORTED_ITS_REST_VERSIONS = ["1.0.2", "1.0.3", "1.1.0"] as const;

/** One supported ITS-REST release. */
export type ItsRestVersion = (typeof SUPPORTED_ITS_REST_VERSIONS)[number];

/** How long a compatibility check holds before the CDR is checked again: 24 hours (R5). */
export const DESCRIPTOR_LIFETIME_SECONDS = 24 * 3600;

/**
 * A CDR the compatibility check passed: its base URL, the ITS-REST release it reported, how the
 * launcher logs in, and `fp`, the check id its sealed credential carries, when it needs one. It carries no
 * secret.
 */
export interface CdrDescriptor {
  readonly url: RemoteCdrUrl;
  readonly version: ItsRestVersion;
  readonly auth: RemoteAuthKind;
  readonly fp: string | undefined;
}

const descriptorClaims = z.strictObject({
  u: z.string(),
  v: z.enum(SUPPORTED_ITS_REST_VERSIONS),
  a: z.enum(["none", "basic", "bearer"]),
  fp: z.string().optional(),
  iat: z.int(),
  exp: z.int(),
});

/**
 * Seals a descriptor with the launcher's sealing key: a compact JWE of `typ` `cdr+jwe` that lives
 * {@link DESCRIPTOR_LIFETIME_SECONDS}. Only the compatibility check calls it, so no other path
 * can name a CDR (docs/architecture.md section 3.12).
 */
export function sealDescriptor(
  sealing: SealingKeys,
  descriptor: CdrDescriptor,
  clock: Clock,
): Promise<string> {
  // NOTE: docs/architecture.md section 1.1, decision D1: the launcher alone reads it, so it is
  // sealed, which authenticates it as a signature would and keeps it small inside the code.
  return seal(
    sealing,
    {
      typ: "cdr+jwe",
      claims: {
        u: descriptor.url,
        v: descriptor.version,
        a: descriptor.auth,
        ...(descriptor.fp === undefined ? {} : { fp: descriptor.fp }),
      },
      lifetimeSeconds: DESCRIPTOR_LIFETIME_SECONDS,
    },
    clock,
  );
}

/**
 * Why the CDR of a launch cannot be used.
 *
 * - `mode-off`: the launch names a remote CDR and `REMOTE_CDR_MODE` is `off` (SSRF R1).
 * - `mode-open`: the launch names a CDR with a credential and the mode is `open`.
 * - `expired`: the compatibility check is over 24 hours old (R5).
 * - `refused`: the descriptor is altered, sealed with another key, or names another login.
 */
export type CdrChoiceProblem = {
  readonly kind: "mode-off" | "mode-open" | "expired" | "refused";
  readonly description: string;
};

/** The CDR a launch reads and writes: the configured one, or a remote one the check passed. */
export type CdrTarget =
  | { readonly kind: "configured" }
  | { readonly kind: "remote"; readonly descriptor: CdrDescriptor };

/**
 * Resolves the CDR choice of launch options: the configured CDR, or the descriptor of a remote
 * CDR when the mode offers one, the descriptor opens and has not expired, and its login is the
 * one the options name.
 */
export async function resolveCdrChoice(
  choice: CdrChoice,
  mode: RemoteCdrMode,
  sealing: SealingKeys,
  clock: Clock,
): Promise<Result<CdrTarget, CdrChoiceProblem>> {
  if (choice.kind === "configured") return ok({ kind: "configured" });
  if (mode === "off") {
    return err({
      kind: "mode-off",
      description:
        "the launch names a CDR of its own, which this launcher does not offer (REMOTE_CDR_MODE is off)",
    });
  }
  if (mode === "open" && choice.auth !== "none") {
    return err({
      kind: "mode-open",
      description:
        "the launch names a CDR with a credential, which this launcher does not hold (REMOTE_CDR_MODE is open)",
    });
  }
  let payload: unknown;
  try {
    payload = await unseal(sealing, choice.descriptor, "cdr+jwe", clock);
  } catch (error) {
    if (!(error instanceof ArtefactError)) throw error;
    return err(
      error.kind === "expired"
        ? {
            kind: "expired",
            description:
              "the compatibility check of the launch's CDR is over 24 hours old; check the CDR again in the launch form",
          }
        : { kind: "refused", description: `the CDR descriptor is refused: ${error.message}` },
    );
  }
  const claims = descriptorClaims.safeParse(payload);
  const matches =
    claims.success &&
    claims.data.a === choice.auth &&
    (claims.data.a === "none") === (claims.data.fp === undefined);
  if (!claims.success || !matches) {
    return err({
      kind: "refused",
      description: "the CDR descriptor does not match the login the launch options name",
    });
  }
  const { u, v, a, fp } = claims.data;
  // NOTE: the launcher sealed this URL after parseRemoteCdrUrl, and the tag proves it unchanged.
  return ok({ kind: "remote", descriptor: { url: u as RemoteCdrUrl, version: v, auth: a, fp } });
}
