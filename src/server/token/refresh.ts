// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { err, ok, type Result } from "../../lib/result";
import { narrowForRefresh, parseScope, scopeErrorCode } from "../../lib/scopes";
import { toNumericDate } from "../clock";
import type { Issuer } from "../discovery/issuer";
import { simulatedDescription, simulates } from "../launch/simulated";
import { sealedScope } from "./authorization-code";
import { grantCdr } from "./cdr";
import { assertionContextOf } from "./client-assertion";
import { authenticateClient, type PresentedClient } from "./client-auth";
import { oauthError, type TokenFailure } from "./errors";
import { issueTokens, refreshLifetime, type TokenResponseBody } from "./issue";
import { decodeRefreshToken, OFFLINE_REFRESH_LIFETIME_SECONDS } from "./refresh-token";
import type { TokenParameters } from "./request";
import type { TokenContext } from "./token";

/**
 * Refreshes an access token (RFC 6749 §6; SMART App Launch 2.2, "Refresh access token").
 *
 * Every refresh rotates the refresh token: the presented one is spent, a new one of the same
 * family and scope is issued, and a spent one presented again revokes the family (RFC 9700
 * §4.14.2). The access token may carry fewer scopes than the grant, never more (decision S6).
 */
export async function refresh(
  parameters: TokenParameters,
  presented: PresentedClient,
  issuer: Issuer,
  context: TokenContext,
): Promise<Result<TokenResponseBody, TokenFailure>> {
  if (parameters.refresh_token === undefined) {
    return err(oauthError("invalid_request", "refresh_token is required (RFC 6749 section 6)"));
  }
  const decoded = await decodeRefreshToken(
    context.sealing,
    parameters.refresh_token,
    context.clock,
  );
  if (!decoded.ok) {
    const why = decoded.error.kind === "refused-artefact" ? decoded.error.message : "malformed";
    return err(oauthError("invalid_grant", `refresh_token is refused: ${why}`));
  }
  const { grant, exp } = decoded.value;
  if (grant.iss !== issuer) {
    return err(oauthError("invalid_grant", "refresh_token was issued under another issuer"));
  }
  // NOTE: RFC 6749 §5.2: an expired refresh token is invalid_grant; simulated where a real expiry
  // is found, before the token is spent or its client authenticated.
  if (simulates(grant.opt, "token-expired-refresh-token")) {
    return err(
      oauthError(
        "invalid_grant",
        simulatedDescription("token-expired-refresh-token", "refresh_token is expired"),
      ),
    );
  }
  const now = context.clock.now();
  if (context.spent.isSpent("family", grant.fam, now)) {
    return err(
      oauthError(
        "invalid_grant",
        "refresh_token belongs to a revoked family: a spent refresh token or a used code was presented again",
      ),
    );
  }
  if (context.spent.isSpent("refresh", grant.jti, now))
    return err(revokeFamily(grant.fam, context));
  const options = grant.opt;
  if (options.launchType === "backend-service") {
    return err(
      oauthError("invalid_grant", "refresh_token carries the options of a backend service"),
    );
  }
  // NOTE: RFC 6749 §6: a confidential client authenticates again; a public client may send
  // client_id, which must name the client the token was issued to.
  const client = await authenticateClient(
    presented,
    { clientId: grant.client_id, registration: options.client },
    "optional",
    assertionContextOf(issuer, context),
  );
  if (!client.ok) return client;

  const original = sealedScope(grant.scope);
  const requested = parameters.scope === undefined ? undefined : parseScope(parameters.scope);
  if (requested !== undefined && !requested.ok) {
    return err(oauthError(scopeErrorCode(requested.error), requested.error.description));
  }
  const narrowed = narrowForRefresh(original, requested?.value);
  if (!narrowed.ok) return err(oauthError("invalid_scope", narrowed.error.description));
  const lifetime = refreshLifetime(original);
  if (lifetime === undefined) {
    return err(
      oauthError("invalid_grant", "refresh_token holds no offline_access or online_access"),
    );
  }
  const cdr = await grantCdr(options, grant.cdr, context, { from: "refresh", fam: grant.fam });
  if (!cdr.ok) return cdr;
  if (!context.spent.spend("refresh", grant.jti, exp, now)) {
    return err(revokeFamily(grant.fam, context));
  }
  return ok(
    await issueTokens(
      {
        issuer,
        clientId: client.value.clientId,
        sub: grant.sub,
        authTime: grant.auth_time,
        scope: narrowed.value,
        // NOTE: RFC 6749 §6: the new refresh token's scope "MUST be identical" to the scope of
        // the refresh token the client presented.
        originalScope: original,
        ehrId: grant.ehrId,
        episodeId: grant.episodeId,
        options,
        family: grant.fam,
        // NOTE: OpenID Connect Core 1.0 §12.2: a refresh response "might not contain an
        // id_token"; the launcher issues one at the code exchange only.
        idToken: undefined,
        cdr: cdr.value,
      },
      context,
    ),
  );
}

function revokeFamily(family: string, context: TokenContext): TokenFailure {
  const now = context.clock.now();
  // NOTE: RFC 9700 §4.14.2: a refresh token presented after rotation invalidates the active
  // refresh token of its family; every token of the family expires within one lifetime from now.
  context.spent.spend("family", family, toNumericDate(now + OFFLINE_REFRESH_LIFETIME_SECONDS), now);
  return oauthError(
    "invalid_grant",
    "refresh_token was already used; every refresh token of its family is revoked (RFC 9700 section 4.14.2)",
  );
}
