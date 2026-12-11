// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { z } from "zod";
import { clientIdSchema, ehrIdSchema, episodeIdSchema } from "../../lib/launch/ids";

/**
 * The claims of an access token the launcher signed, as the introspection endpoint reads them
 * back after the signature, `typ`, `iss` and `exp` verified.
 *
 * Beyond the RFC 9068 §2.2 claims it carries private claims (RFC 9068 §2.2.2; RFC 7519 §4.3),
 * read by the launcher alone:
 *
 * - `fam`: the refresh family, the `jti` of the authorization code, so a revoked family makes the
 *   token inactive (decision 2026-12-11 on #19). Only an interactive launch has one; a backend
 *   service token carries none.
 * - `grant_scope`: the `scope` of the token response that issued the token, which introspection
 *   returns (SMART App Launch 2.2, token-introspection: "As included in the original access token
 *   response"); the `scope` claim holds only the resource and identity scopes (decision T7).
 * - `need_patient_banner`: the token response value, sent with `ehrId`.
 *
 * Other claims are ignored, so a later private claim does not make a token unreadable.
 */
export const accessTokenClaimsSchema = z.object({
  iss: z.string(),
  sub: z.string().min(1),
  aud: z.union([z.string(), z.array(z.string()).min(1)]),
  client_id: clientIdSchema,
  scope: z.string().optional(),
  jti: z.string().min(1),
  iat: z.int().nonnegative(),
  exp: z.int().nonnegative(),
  auth_time: z.int().nonnegative().optional(),
  ehrId: ehrIdSchema.optional(),
  episodeId: episodeIdSchema.optional(),
  fam: z.uuid().optional(),
  grant_scope: z.string(),
  need_patient_banner: z.boolean().optional(),
});

/** The claims of an access token, as {@link accessTokenClaimsSchema} parsed them. */
export type AccessTokenClaims = z.output<typeof accessTokenClaimsSchema>;
