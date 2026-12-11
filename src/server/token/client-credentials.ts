// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { BackendClient } from "../../lib/launch/client";
import type { LaunchOptions } from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import {
  grantScopes,
  parseScope,
  type ScopeSet,
  scopeErrorCode,
  serializeScopeSet,
} from "../../lib/scopes";
import type { ResolvedIssuer } from "../discovery/handler";
import type { Issuer } from "../discovery/issuer";
import { signJwt } from "../jose/jwt";
import { simulatedErrorClaim, simulates } from "../launch/simulated";
import { sealedScope } from "./authorization-code";
import { grantCdr } from "./cdr";
import { assertionContextOf } from "./client-assertion";
import {
  type AuthenticatedClient,
  authenticateBackendClient,
  authenticateClient,
  type PresentedClient,
} from "./client-auth";
import { basicClientError, oauthError, simulatedInvalidClient, type TokenFailure } from "./errors";
import { accessTokenAudience, type TokenResponseBody } from "./issue";
import type { TokenParameters } from "./request";
import type { TokenContext } from "./token";

/**
 * The default access token lifetime of a backend service: five minutes (SMART App Launch 2.2,
 * Backend Services: `expires_in` "The recommended value is `300`").
 */
export const BACKEND_ACCESS_TOKEN_LIFETIME_SECONDS = 300;

/**
 * Answers a `client_credentials` request (RFC 6749 §4.4; SMART App Launch 2.2, Backend Services,
 * "Obtain access token").
 *
 * Only the issuer of a backend-service launch serves the grant, to the client its options
 * register, authenticated with a `private_key_jwt` assertion. The answer carries an access token
 * for `system/` scopes, with no refresh token, no `id_token` and no launch context.
 */
export async function clientCredentials(
  parameters: TokenParameters,
  presented: PresentedClient,
  resolved: ResolvedIssuer,
  context: TokenContext,
): Promise<Result<TokenResponseBody, TokenFailure>> {
  const { issuer, options } = resolved;
  const assertionContext = assertionContextOf(issuer, context);
  if (options.launchType !== "backend-service") {
    return err(await refuseInteractive(presented, options, assertionContext));
  }
  const client = await authenticateBackendClient(presented, options.client, assertionContext);
  if (!client.ok) return client;
  // NOTE: RFC 6749 §5.2, invalid_client; simulated once the real assertion has verified.
  if (simulates(options, "token-invalid-client")) {
    return err(simulatedInvalidClient(presented.method === "client_secret_basic"));
  }
  const scope = grantBackendScope(parameters.scope, options.client);
  if (!scope.ok) return scope;
  // NOTE: docs/architecture.md section 3.12 (R1): a backend service reaches a remote CDR without a
  // credential only, and never while REMOTE_CDR_MODE is off.
  const cdr = await grantCdr(options, undefined, context, undefined);
  if (!cdr.ok) return cdr;
  const expiresIn = options.accessTokenLifetime ?? BACKEND_ACCESS_TOKEN_LIFETIME_SECONDS;
  return ok(
    await issueBackendToken(issuer, client.value, scope.value, expiresIn, options, context),
  );
}

/**
 * Refuses the grant under the issuer of an interactive launch.
 *
 * A public or open-mode client cannot use the grant at all (RFC 6749 §4.4: "MUST only be used by
 * confidential clients"), so it is `invalid_client`. A registered confidential client is
 * authenticated first, so a wrong credential reads as one; once authenticated it is
 * `unauthorized_client`, since its registration is not a backend service (RFC 6749 §5.2).
 */
async function refuseInteractive(
  presented: PresentedClient,
  options: Exclude<LaunchOptions, { readonly launchType: "backend-service" }>,
  assertionContext: Parameters<typeof authenticateClient>[3],
): Promise<TokenFailure> {
  const registration = options.client;
  const advice =
    "the client_credentials grant is served under the issuer of a backend-service launch, whose client is confidential-asymmetric (SMART App Launch 2.2, Backend Services)";
  if (registration.mode === "open" || registration.auth.type === "public") {
    const who =
      registration.mode === "open"
        ? "an open-mode client, which is public"
        : `client ${registration.clientId}, which is public`;
    const description = `client_credentials is for confidential clients only (RFC 6749 section 4.4); the launch options of this issuer register ${who}; ${advice}`;
    // NOTE: RFC 6749 §5.2: a client that tried HTTP Basic gets the 401 with a Basic challenge.
    return presented.method === "client_secret_basic"
      ? basicClientError(description)
      : oauthError("invalid_client", description);
  }
  const client = await authenticateClient(
    presented,
    { clientId: registration.clientId, registration },
    "optional",
    assertionContext,
  );
  if (!client.ok) return client.error;
  return oauthError(
    "unauthorized_client",
    `client ${client.value.clientId} is registered for a${options.launchType === "ehr" ? "n ehr" : " standalone"} launch, not a backend service; ${advice}`,
  );
}

/**
 * Grants the requested scopes a backend registration allows.
 *
 * `scope` is required. Only `system/` scopes are admitted: a `patient/`, `user/`, launch,
 * identity or refresh scope is `invalid_scope`. A scope the registration covers in part is
 * narrowed and one it does not cover is left out, as in every grant (section 3.1 of the design);
 * a request that leaves nothing granted is `invalid_scope`.
 */
function grantBackendScope(
  requestedScope: string | undefined,
  client: BackendClient,
): Result<ScopeSet, TokenFailure> {
  if (requestedScope === undefined) {
    // NOTE: SMART App Launch 2.2, Backend Services, "Request": scope is "required"; RFC 6749
    // §3.3: an omitted scope is either defaulted or fails "indicating an invalid scope".
    return err(
      oauthError(
        "invalid_scope",
        "scope is required in a client_credentials request (SMART App Launch 2.2, Backend Services)",
      ),
    );
  }
  const requested = parseScope(requestedScope);
  if (!requested.ok) {
    return err(oauthError(scopeErrorCode(requested.error), requested.error.description));
  }
  // NOTE: SMART App Launch 2.2, Backend Services, "Evaluate Requested Access": the server "SHALL
  // mediate the request to assure that the scope requested is within the scope pre-authorized";
  // the response scope "can be different from the scopes requested" (RFC 6749 §3.3).
  const grant = grantScopes(requested.value, {
    flow: "client_credentials",
    registered: sealedScope(client.scope),
  });
  if (!grant.ok) return err(oauthError(scopeErrorCode(grant.error), grant.error.description));
  if (grant.value.granted.length === 0) {
    return err(
      oauthError(
        "invalid_scope",
        `scope grants nothing: client ${client.clientId} is registered for ${client.scope}, and no requested scope falls within it`,
      ),
    );
  }
  return ok(grant.value.granted);
}

/**
 * Signs the access token of a backend service and returns the token response.
 *
 * The token has no user: `sub` is the `client_id` and there is no `auth_time` or launch context.
 */
async function issueBackendToken(
  issuer: Issuer,
  client: AuthenticatedClient,
  scope: ScopeSet,
  expiresIn: number,
  options: LaunchOptions,
  context: TokenContext,
): Promise<TokenResponseBody> {
  const audience = accessTokenAudience(issuer, scope);
  const granted = serializeScopeSet(scope);
  // NOTE: RFC 9068 §2.2: iss, exp, aud, sub, client_id, iat and jti are required; for a grant
  // with no resource owner, sub is the client's id; grant_scope is read back by introspection.
  const accessToken = await signJwt(
    context.signing,
    {
      typ: "at+jwt",
      claims: {
        iss: issuer,
        sub: client.clientId,
        aud: audience.aud,
        client_id: client.clientId,
        ...(audience.scope === undefined ? {} : { scope: audience.scope }),
        jti: crypto.randomUUID(),
        grant_scope: granted,
        ...simulatedErrorClaim(options),
      },
      lifetimeSeconds: expiresIn,
    },
    context.clock,
  );
  // NOTE: SMART App Launch 2.2, Backend Services, "Issue Access Token": access_token, token_type,
  // expires_in and scope; "Refresh tokens SHOULD NOT be issued".
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: expiresIn,
    scope: granted,
  };
}
