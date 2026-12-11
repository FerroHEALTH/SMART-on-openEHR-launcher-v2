// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { z } from "zod";
import { clientIdSchema, ehrIdSchema, episodeIdSchema } from "../../lib/launch/ids";
import { type LaunchOptions, parseLaunchOptions } from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import { type Clock, type NumericDate, toNumericDate } from "../clock";
import { ArtefactError, type ArtefactErrorKind } from "../jose/artefact-error";
import { seal, unseal } from "../jose/seal";
import type { SealingKeys } from "../keys/key-ring";

/** The lifetime of an `offline_access` refresh token since its last use: 30 days (D4). */
export const OFFLINE_REFRESH_LIFETIME_SECONDS = 30 * 86_400;

/** The lifetime of an `online_access` refresh token since its last use: 8 hours (D4). */
export const ONLINE_REFRESH_LIFETIME_SECONDS = 8 * 3_600;

const refreshSchema = z.strictObject({
  /** A random id, spent when the token is rotated (RFC 9700 §4.14.2). */
  jti: z.uuid(),
  /** The family: the `jti` of the authorization code every rotation descends from. */
  fam: z.uuid(),
  iss: z.string(),
  client_id: clientIdSchema,
  /** The scopes of the original grant, the ceiling of every refresh (RFC 6749 §6). */
  scope: z.string(),
  sub: z.string(),
  auth_time: z.int().nonnegative(),
  ehrId: ehrIdSchema.optional(),
  episodeId: episodeIdSchema.optional(),
  /** The launch options, so a refresh authenticates the client the launch registered. */
  opt: z.unknown(),
  /** The sealed credential of a CDR the developer named, still sealed with the remote CDR key. */
  cdr: z.string().optional(),
});

/** What a refresh token carries. */
export type RefreshGrant = Omit<z.output<typeof refreshSchema>, "opt"> & {
  readonly opt: LaunchOptions;
};

/** A refresh token as it was opened, with its expiry for the store of spent ids. */
export interface OpenedRefreshToken {
  readonly grant: RefreshGrant;
  readonly exp: NumericDate;
}

/**
 * Seals a refresh token: a compact JWE of `typ` `refresh+jwe` (decision D1) that lives
 * `lifetimeSeconds` from now.
 */
export async function encodeRefreshToken(
  sealing: SealingKeys,
  grant: RefreshGrant,
  lifetimeSeconds: number,
  clock: Clock,
): Promise<string> {
  return seal(sealing, { typ: "refresh+jwe", claims: { ...grant }, lifetimeSeconds }, clock);
}

/** Why a refresh token was refused. It is never repaired. */
export type RefreshTokenError =
  | {
      readonly kind: "refused-artefact";
      readonly reason: ArtefactErrorKind;
      readonly message: string;
    }
  | { readonly kind: "malformed"; readonly cause: unknown };

/** Opens a refresh token: altered, expired, foreign or another `typ` is refused. */
export async function decodeRefreshToken(
  sealing: SealingKeys,
  token: string,
  clock: Clock,
): Promise<Result<OpenedRefreshToken, RefreshTokenError>> {
  let payload: unknown;
  try {
    payload = await unseal(sealing, token, "refresh+jwe", clock);
  } catch (error) {
    if (!(error instanceof ArtefactError)) throw error;
    return err({ kind: "refused-artefact", reason: error.kind, message: error.message });
  }
  const claims = refreshSchema.extend({ iat: z.int(), exp: z.int() }).safeParse(payload);
  if (!claims.success) return err({ kind: "malformed", cause: claims.error });
  const options = parseLaunchOptions(claims.data.opt);
  if (!options.ok) return err({ kind: "malformed", cause: options.error.cause });
  const { iat: _iat, exp, ...grant } = claims.data;
  return ok({ grant: { ...grant, opt: options.value }, exp: toNumericDate(exp) });
}
