// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { ClientId, EhrId, EpisodeId } from "../../lib/launch/ids";
import { frameShowsBanner } from "../../lib/launch/options";
import { type ScopeSet, serializeScopeSet, toScopeSet } from "../../lib/scopes";
import type { InteractiveOptions } from "../authorize/client";
import type { Clock } from "../clock";
import type { LauncherOrigin } from "../config/origin";
import { type Issuer, openehrRestBase, userinfoEndpoint } from "../discovery/issuer";
import { signJwt } from "../jose/jwt";
import type { SealingKeys, SigningKeys } from "../keys/key-ring";
import { simulatedErrorClaim } from "../launch/simulated";
import { smartStyleUrl } from "../style/smart-style";
import {
  encodeRefreshToken,
  OFFLINE_REFRESH_LIFETIME_SECONDS,
  ONLINE_REFRESH_LIFETIME_SECONDS,
} from "./refresh-token";

/** The default access token lifetime: one hour (SMART App Launch 2.2, "Obtain access token"). */
export const DEFAULT_ACCESS_TOKEN_LIFETIME_SECONDS = 3600;

/** The `id_token` lifetime: one hour (decision D4). */
export const ID_TOKEN_LIFETIME_SECONDS = 3600;

/** The keys, clock and origin the token endpoint issues with. */
export interface IssueContext {
  readonly origin: LauncherOrigin;
  readonly sealing: SealingKeys;
  readonly signing: SigningKeys;
  readonly clock: Clock;
}

/** What one token response is issued from: the grant after every check passed. */
export interface IssueInput {
  readonly issuer: Issuer;
  readonly clientId: ClientId;
  readonly sub: string;
  readonly authTime: number;
  /** The scopes this access token carries. */
  readonly scope: ScopeSet;
  /** The scopes of the original grant, which every refresh token of the family carries. */
  readonly originalScope: ScopeSet;
  readonly ehrId: EhrId | undefined;
  readonly episodeId: EpisodeId | undefined;
  readonly options: InteractiveOptions;
  /** The refresh family: the `jti` of the authorization code. */
  readonly family: string;
  /** Issue an `id_token`: an authorization code exchange that granted `openid`. */
  readonly idToken: { readonly nonce: string | undefined } | undefined;
  /** The sealed credential of a CDR the developer named, copied into both tokens (R1). */
  readonly cdr: string | undefined;
}

/** The JSON body of a successful token response (SMART App Launch 2.2; SMART on openEHR). */
export interface TokenResponseBody {
  readonly access_token: string;
  readonly token_type: "Bearer";
  readonly expires_in: number;
  readonly scope: string;
  readonly id_token?: string;
  readonly refresh_token?: string;
  readonly ehrId?: EhrId;
  readonly episodeId?: EpisodeId;
  readonly need_patient_banner?: boolean;
  /** Present in an interactive launch; a backend service has no user interface to style. */
  readonly smart_style_url?: string;
}

function has(set: ScopeSet, scope: string): boolean {
  return set.some((s) => s.scope === scope);
}

/**
 * Returns the `aud` and `scope` claims of an access token for the scopes it carries.
 *
 * `aud` is the `org.openehr.rest` base, plus the UserInfo endpoint when `openid` is granted.
 * `scope` holds only the scopes with meaning at those audiences: the resource scopes for the
 * base, `openid` and `profile` for UserInfo. It is left out when none remains.
 */
export function accessTokenAudience(
  issuer: Issuer,
  scope: ScopeSet,
): { readonly aud: string | string[]; readonly scope: string | undefined } {
  const openid = has(scope, "openid");
  // NOTE: RFC 9068 §2.2.3: every scope in the claim "MUST have meaning for the resources
  // indicated in the aud claim"; §5: a distinct aud per resource; §4: a resource server rejects a
  // token whose aud does not name it. launch, launch/* and the refresh scopes act at the
  // authorization server only, so they stay in the token response scope and out of the claim.
  const meaningful = scope.filter(
    (s) => s.kind === "resource" || (s.kind === "identity" && openid),
  );
  const base = openehrRestBase(issuer);
  return {
    aud: openid ? [base, userinfoEndpoint(issuer)] : base,
    scope: meaningful.length === 0 ? undefined : serializeScopeSet(toScopeSet(meaningful)),
  };
}

/** Returns the lifetime of the refresh tokens of a grant, or `undefined` when it grants none. */
export function refreshLifetime(originalScope: ScopeSet): number | undefined {
  if (has(originalScope, "offline_access")) return OFFLINE_REFRESH_LIFETIME_SECONDS;
  if (has(originalScope, "online_access")) return ONLINE_REFRESH_LIFETIME_SECONDS;
  return undefined;
}

/**
 * Issues the access token, the `id_token` and the refresh token of one token response, with the
 * launch context.
 *
 * The response carries no client secret, PKCE value or launch option; those stay sealed in the
 * refresh token, which only the launcher opens.
 */
export async function issueTokens(
  input: IssueInput,
  context: IssueContext,
): Promise<TokenResponseBody> {
  const expiresIn = input.options.accessTokenLifetime ?? DEFAULT_ACCESS_TOKEN_LIFETIME_SECONDS;
  const scope = serializeScopeSet(input.scope);
  const launchContext = {
    ...(input.ehrId === undefined ? {} : { ehrId: input.ehrId }),
    ...(input.episodeId === undefined ? {} : { episodeId: input.episodeId }),
  };
  const audience = accessTokenAudience(input.issuer, input.scope);
  // NOTE: SMART App Launch 2.2, "Launch context arrives with your access_token": need_patient_banner
  // is false only inside the simulated EHR frame while it shows its own banner.
  const banner = !frameShowsBanner(input.options);
  // NOTE: RFC 9068 §2.2: iss, exp, aud, sub, client_id, iat and jti are required and scope SHOULD
  // be present; the launch context, fam and grant_scope are private claims (§2.2.2).
  const accessToken = await signJwt(
    context.signing,
    {
      typ: "at+jwt",
      claims: {
        iss: input.issuer,
        sub: input.sub,
        aud: audience.aud,
        client_id: input.clientId,
        ...(audience.scope === undefined ? {} : { scope: audience.scope }),
        jti: crypto.randomUUID(),
        auth_time: input.authTime,
        ...launchContext,
        ...(input.ehrId === undefined ? {} : { need_patient_banner: banner }),
        fam: input.family,
        grant_scope: scope,
        ...simulatedErrorClaim(input.options),
        // NOTE: RFC 9068 §6: a claim the app should not read is encrypted; `cdr` stays sealed
        // with the remote CDR key, which only the launcher holds (R1).
        ...(input.cdr === undefined ? {} : { cdr: input.cdr }),
        // NOTE: docs/architecture.md section 3.12: an EHR launch's options travel in the `launch`
        // value, not the issuer, so the token names its CDR for the proxy of the plain issuer.
        ...(input.options.cdr.kind === "remote"
          ? {
              cdr_choice: {
                auth: input.options.cdr.auth,
                descriptor: input.options.cdr.descriptor,
              },
            }
          : {}),
      },
      lifetimeSeconds: expiresIn,
    },
    context.clock,
  );
  const idToken =
    input.idToken === undefined
      ? undefined
      : await signJwt(
          context.signing,
          {
            typ: "JWT",
            // NOTE: OpenID Connect Core 1.0 §2: iss, sub, aud, exp and iat are required; the
            // id_token carries no name, fhirUser or launch context (decision D6).
            claims: {
              iss: input.issuer,
              sub: input.sub,
              aud: input.clientId,
              auth_time: input.authTime,
              ...(input.idToken.nonce === undefined ? {} : { nonce: input.idToken.nonce }),
            },
            lifetimeSeconds: ID_TOKEN_LIFETIME_SECONDS,
          },
          context.clock,
        );
  const lifetime = refreshLifetime(input.originalScope);
  const refreshToken =
    lifetime === undefined
      ? undefined
      : await encodeRefreshToken(
          context.sealing,
          {
            jti: crypto.randomUUID(),
            fam: input.family,
            iss: input.issuer,
            client_id: input.clientId,
            scope: serializeScopeSet(input.originalScope),
            sub: input.sub,
            auth_time: input.authTime,
            ...launchContext,
            opt: input.options,
            ...(input.cdr === undefined ? {} : { cdr: input.cdr }),
          },
          lifetime,
          context.clock,
        );
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: expiresIn,
    scope,
    ...(idToken === undefined ? {} : { id_token: idToken }),
    ...(refreshToken === undefined ? {} : { refresh_token: refreshToken }),
    ...launchContext,
    ...(input.ehrId === undefined ? {} : { need_patient_banner: banner }),
    smart_style_url: smartStyleUrl(context.origin),
  };
}
