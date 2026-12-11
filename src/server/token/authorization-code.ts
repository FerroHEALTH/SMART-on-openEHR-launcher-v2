// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import { err, ok, type Result } from "../../lib/result";
import { parseScope, type ScopeSet } from "../../lib/scopes";
import { CODE_LIFETIME_SECONDS, decodeAuthorizationCode } from "../authorize/code";
import { toNumericDate } from "../clock";
import type { Issuer } from "../discovery/issuer";
import { simulates } from "../launch/simulated";
import { grantCdr } from "./cdr";
import { assertionContextOf } from "./client-assertion";
import { authenticateClient, type PresentedClient } from "./client-auth";
import { oauthError, simulatedInvalidClient, type TokenFailure } from "./errors";
import { issueTokens, type TokenResponseBody } from "./issue";
import { verifyPkce } from "./pkce";
import { OFFLINE_REFRESH_LIFETIME_SECONDS } from "./refresh-token";
import type { TokenParameters } from "./request";
import type { TokenContext } from "./token";

/**
 * Parses the canonical scope string the launcher sealed itself.
 *
 * @throws Error when it does not parse, which is a defect of the launcher, never of the client.
 */
export function sealedScope(scope: string): ScopeSet {
  const parsed = parseScope(scope);
  if (!parsed.ok) {
    throw new Error(`a sealed grant holds a scope the parser refuses: ${parsed.error.description}`);
  }
  return parsed.value;
}

function refuseReusedCode(jti: string, context: TokenContext): TokenFailure {
  const now = context.clock.now();
  // NOTE: RFC 6749 §4.1.2: a code used twice "MUST" be denied and the tokens issued from it
  // SHOULD be revoked; the refresh family is revoked, access tokens expire on their own.
  context.spent.spend("family", jti, toNumericDate(now + OFFLINE_REFRESH_LIFETIME_SECONDS), now);
  return oauthError(
    "invalid_grant",
    "code was already used; the refresh tokens issued from it are revoked (RFC 6749 section 4.1.2)",
  );
}

/**
 * Exchanges an authorization code (RFC 6749 §4.1.3; SMART App Launch 2.2, "Obtain access token").
 *
 * The code is single use: a second presentation is `invalid_grant` and revokes the refresh
 * family the first exchange started (RFC 6749 §4.1.2).
 */
export async function exchangeCode(
  parameters: TokenParameters,
  presented: PresentedClient,
  issuer: Issuer,
  context: TokenContext,
): Promise<Result<TokenResponseBody, TokenFailure>> {
  if (parameters.code === undefined) {
    return err(oauthError("invalid_request", "code is required (RFC 6749 section 4.1.3)"));
  }
  if (parameters.redirect_uri === undefined) {
    // NOTE: SMART App Launch 2.2, "Obtain access token": redirect_uri is required.
    return err(oauthError("invalid_request", "redirect_uri is required (RFC 6749 section 4.1.3)"));
  }
  const decoded = await decodeAuthorizationCode(context.sealing, parameters.code, context.clock);
  if (!decoded.ok) {
    const why =
      decoded.error.kind === "refused-artefact" ? decoded.error.cause.message : "malformed";
    return err(oauthError("invalid_grant", `code is refused: ${why}`));
  }
  const grant = decoded.value;
  if (grant.iss !== issuer) {
    return err(oauthError("invalid_grant", "code was issued under another issuer"));
  }
  const now = context.clock.now();
  if (context.spent.isSpent("code", grant.jti, now))
    return err(refuseReusedCode(grant.jti, context));
  const options = grant.opt;
  if (options.launchType === "backend-service") {
    return err(oauthError("invalid_grant", "code carries the options of a backend service"));
  }
  const client = await authenticateClient(
    presented,
    { clientId: grant.client_id, registration: options.client },
    "required",
    assertionContextOf(issuer, context),
  );
  if (!client.ok) return client;
  // NOTE: RFC 6749 §4.1.3: redirect_uri must be "identical" to the one of the authorization
  // request, compared as a string (RFC 9700 §4.1.3).
  if (parameters.redirect_uri !== grant.redirect_uri) {
    return err(
      oauthError(
        "invalid_grant",
        "redirect_uri does not match the redirect_uri of the authorization request, character for character (RFC 6749 section 4.1.3)",
      ),
    );
  }
  const pkce = await verifyPkce(grant.code_challenge, parameters.code_verifier);
  if (!pkce.ok) return pkce;
  // NOTE: RFC 6749 §5.2, invalid_client; simulated once every real check has passed, and the
  // code stays unspent, as it does when real client authentication fails.
  if (simulates(options, "token-invalid-client")) {
    return err(simulatedInvalidClient(presented.method === "client_secret_basic"));
  }
  const cdr = await grantCdr(options, grant.cdr, context, { from: "code", fam: grant.jti });
  if (!cdr.ok) return cdr;
  if (!context.spent.spend("code", grant.jti, toNumericDate(now + CODE_LIFETIME_SECONDS), now)) {
    return err(refuseReusedCode(grant.jti, context));
  }
  const scope = sealedScope(grant.scope);
  const openid = scope.some((s) => s.scope === "openid");
  return ok(
    await issueTokens(
      {
        issuer,
        clientId: client.value.clientId,
        sub: grant.sub,
        authTime: grant.auth_time,
        scope,
        originalScope: scope,
        ehrId: grant.ehrId,
        episodeId: grant.episodeId,
        options,
        family: grant.jti,
        // NOTE: SMART App Launch 2.2, "Scopes for requesting identity data": an id_token comes
        // alongside the access token when openid is granted (OpenID Connect Core 1.0 §3.1.3.3).
        idToken: openid ? { nonce: grant.nonce } : undefined,
        cdr: cdr.value,
      },
      context,
    ),
  );
}
