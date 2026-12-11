// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { ClientId, EhrId, EpisodeId } from "../../lib/launch/ids";
import type { LaunchOptions } from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import type { Clock } from "../clock";
import type { LauncherOrigin } from "../config/origin";
import type { Issuer } from "../discovery/issuer";
import { ArtefactError } from "../jose/artefact-error";
import { verifyJwt } from "../jose/jwt";
import type { SealingKeys, SigningKeys } from "../keys/key-ring";
import type { SpentIdStore } from "../spent-ids";
import { smartStyleUrl } from "../style/smart-style";
import { accessTokenClaimsSchema } from "../token/access-token";
import { decodeRefreshToken } from "../token/refresh-token";

/** What inspecting a token needs from the server. */
export interface InspectContext {
  readonly origin: LauncherOrigin;
  readonly sealing: SealingKeys;
  readonly signing: SigningKeys;
  readonly clock: Clock;
  readonly spent: SpentIdStore;
}

/**
 * The answer about an active token (RFC 7662 §2.2; SMART App Launch 2.2, token-introspection):
 * `scope`, `client_id` and `exp` always, `iss` and `sub` always, and every launch context
 * parameter of the token response that issued it.
 */
export interface ActiveTokenBody {
  readonly active: true;
  readonly scope: string;
  readonly client_id: ClientId;
  readonly exp: number;
  readonly iat?: number;
  readonly iss: string;
  readonly sub: string;
  readonly aud?: string | readonly string[];
  readonly token_type?: "Bearer";
  readonly ehrId?: EhrId;
  readonly episodeId?: EpisodeId;
  readonly need_patient_banner?: boolean;
  readonly smart_style_url?: string;
}

/** The answer of the endpoint: an active token, or `active: false` and nothing else. */
export type IntrospectionBody = ActiveTokenBody | { readonly active: false };

/**
 * Inspects an access token the launcher signed under `issuer`, for introspection or to authorize
 * the call itself.
 *
 * It is active when the signature, `typ` `at+jwt`, `iss` and `exp` verify (RFC 7662 §4), its
 * claims parse, and its refresh family is not revoked.
 *
 * @returns the active body, or why the token is inactive: a reason the endpoint tells only the
 *   caller about its own bearer token, never about the token it introspects (RFC 7662 §2.2).
 */
export async function inspectAccessToken(
  token: string,
  issuer: Issuer,
  context: InspectContext,
): Promise<Result<ActiveTokenBody, string>> {
  let payload: unknown;
  try {
    // NOTE: RFC 7662 §4: the server checks expiry, the signature and revocation; RFC 9068 §4 and
    // RFC 8725 §3.11: the typ and the exact iss, so a token of another issuer is inactive.
    ({ payload } = await verifyJwt(
      context.signing,
      token,
      { typ: "at+jwt", issuer },
      context.clock,
    ));
  } catch (error) {
    if (error instanceof ArtefactError) return err(error.message);
    throw error;
  }
  const claims = accessTokenClaimsSchema.safeParse(payload);
  if (!claims.success) {
    return err("the access token lacks a claim the launcher issues, or one is malformed");
  }
  const c = claims.data;
  if (c.fam !== undefined && context.spent.isSpent("family", c.fam, context.clock.now())) {
    // NOTE: decision 2026-12-11 on #19: a revoked refresh family makes its access tokens inactive
    // (RFC 6749 §4.1.2: "SHOULD revoke (when possible)"; RFC 7662 §4).
    return err(
      "the access token belongs to a revoked grant: a used code or refresh token was presented again",
    );
  }
  return ok({
    active: true,
    // NOTE: SMART App Launch 2.2, token-introspection: scope "As included in the original access
    // token response", which grant_scope holds; the scope claim holds less (decision T7).
    scope: c.grant_scope,
    client_id: c.client_id,
    exp: c.exp,
    iat: c.iat,
    iss: c.iss,
    sub: c.sub,
    aud: c.aud,
    token_type: "Bearer",
    ...(c.ehrId === undefined ? {} : { ehrId: c.ehrId }),
    ...(c.episodeId === undefined ? {} : { episodeId: c.episodeId }),
    ...(c.need_patient_banner === undefined ? {} : { need_patient_banner: c.need_patient_banner }),
    // NOTE: SMART App Launch 2.2, token-introspection: a launch context parameter is returned when
    // the token response held it; a backend service response (no fam) holds no smart_style_url.
    ...(c.fam === undefined ? {} : { smart_style_url: smartStyleUrl(context.origin) }),
  });
}

function bannerOf(options: LaunchOptions): boolean {
  return !(options.launchType === "ehr" && options.simulateEhrFrame);
}

/**
 * Inspects a refresh token the launcher sealed under `issuer` (RFC 7662 §2.1 covers refresh
 * tokens): active when it opens, has not expired, was not spent by a rotation and its family is
 * not revoked.
 *
 * `scope` is the grant the refresh token carries, the ceiling of every refresh (RFC 6749 §6).
 */
export async function inspectRefreshToken(
  token: string,
  issuer: Issuer,
  context: InspectContext,
): Promise<Result<ActiveTokenBody, string>> {
  const decoded = await decodeRefreshToken(context.sealing, token, context.clock);
  if (!decoded.ok) return err("the refresh token does not open");
  const { grant, exp } = decoded.value;
  const now = context.clock.now();
  if (grant.iss !== issuer) return err("the refresh token was issued under another issuer");
  if (context.spent.isSpent("family", grant.fam, now)) return err("its family is revoked");
  if (context.spent.isSpent("refresh", grant.jti, now)) return err("it was rotated away");
  return ok({
    active: true,
    scope: grant.scope,
    client_id: grant.client_id,
    exp,
    iss: grant.iss,
    sub: grant.sub,
    ...(grant.ehrId === undefined ? {} : { ehrId: grant.ehrId }),
    ...(grant.episodeId === undefined ? {} : { episodeId: grant.episodeId }),
    ...(grant.ehrId === undefined ? {} : { need_patient_banner: bannerOf(grant.opt) }),
    smart_style_url: smartStyleUrl(context.origin),
  });
}

/**
 * Answers what the endpoint says about `token`: the body of an active access or refresh token,
 * otherwise `{"active": false}` with no reason (RFC 7662 §2.2: the server "SHOULD NOT include any
 * additional information about an inactive token").
 *
 * `token_type_hint` is ignored: RFC 7662 §2.1 lets the server detect the type, and an access
 * token is tried before a refresh token.
 */
export async function inspectToken(
  token: string,
  issuer: Issuer,
  context: InspectContext,
): Promise<IntrospectionBody> {
  const access = await inspectAccessToken(token, issuer, context);
  if (access.ok) return access.value;
  const refresh = await inspectRefreshToken(token, issuer, context);
  return refresh.ok ? refresh.value : { active: false };
}
