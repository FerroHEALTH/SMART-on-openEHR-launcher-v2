// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { z } from "zod";
import { clientIdSchema, ehrIdSchema, episodeIdSchema } from "../../lib/launch/ids";
import { type LaunchOptions, parseLaunchOptions } from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import type { Clock } from "../clock";
import { ArtefactError, type ArtefactErrorKind } from "../jose/artefact-error";
import { seal, unseal } from "../jose/seal";
import type { SealingKeys } from "../keys/key-ring";

/**
 * The lifetime of an authorization code: 60 seconds (decision D4; SMART App Launch 2.2, "Obtain
 * authorization code": codes are "usually expiring within around one minute").
 */
export const CODE_LIFETIME_SECONDS = 60;

const grantSchema = z.strictObject({
  /** A random id, spent at the token endpoint so a code is used once (RFC 6749 §4.1.2). */
  jti: z.uuid(),
  /** The issuer the code was issued under; the token endpoint must be under the same one. */
  iss: z.string(),
  client_id: clientIdSchema,
  redirect_uri: z.string(),
  code_challenge: z.string().optional(),
  /** The granted scopes in canonical form, as the token response `scope` carries them. */
  scope: z.string(),
  sub: z.string(),
  auth_time: z.int().nonnegative(),
  ehrId: ehrIdSchema.optional(),
  episodeId: episodeIdSchema.optional(),
  nonce: z.string().optional(),
  /** The launch options, so the token endpoint authenticates the client the launch registered. */
  opt: z.unknown(),
  /** The sealed credential of a CDR the developer named, still sealed with the remote CDR key. */
  cdr: z.string().optional(),
});

/** What an authorization code carries (section 3.5 of the design: the code's grant). */
export type CodeGrant = Omit<z.output<typeof grantSchema>, "opt"> & {
  readonly opt: LaunchOptions;
};

/**
 * Seals a grant as a single-use authorization code: a compact JWE of `typ` `code+jwe` that
 * lives {@link CODE_LIFETIME_SECONDS} (decision D1).
 */
export async function encodeAuthorizationCode(
  sealing: SealingKeys,
  grant: CodeGrant,
  clock: Clock,
): Promise<string> {
  return seal(
    sealing,
    { typ: "code+jwe", claims: { ...grant }, lifetimeSeconds: CODE_LIFETIME_SECONDS },
    clock,
  );
}

/** Why an authorization code was refused. It is never repaired. */
export type CodeError =
  | {
      readonly kind: "refused-artefact";
      readonly reason: ArtefactErrorKind;
      readonly cause: ArtefactError;
    }
  | { readonly kind: "malformed"; readonly cause: unknown };

/**
 * Opens an authorization code: altered, expired, foreign or another `typ` is refused.
 *
 * It does not check single use, which the token endpoint does with the store of spent ids
 * (decision D2).
 */
export async function decodeAuthorizationCode(
  sealing: SealingKeys,
  code: string,
  clock: Clock,
): Promise<Result<CodeGrant, CodeError>> {
  let payload: unknown;
  try {
    payload = await unseal(sealing, code, "code+jwe", clock);
  } catch (error) {
    if (!(error instanceof ArtefactError)) throw error;
    return err({ kind: "refused-artefact", reason: error.kind, cause: error });
  }
  const claims = grantSchema.extend({ iat: z.int(), exp: z.int() }).safeParse(payload);
  if (!claims.success) return err({ kind: "malformed", cause: claims.error });
  const options = parseLaunchOptions(claims.data.opt);
  if (!options.ok) return err({ kind: "malformed", cause: options.error.cause });
  const { iat: _iat, exp: _exp, ...grant } = claims.data;
  return ok({ ...grant, opt: options.value });
}
