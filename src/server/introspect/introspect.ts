// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import "@tanstack/react-start/server-only";
import type { ClientAuth } from "../../lib/launch/client";
import type { LaunchOptions } from "../../lib/launch/options";
import { err, ok, type Result } from "../../lib/result";
import type { Feature } from "../discovery/features";
import { type DiscoveryContext, type IssuerPath, resolveIssuerOptions } from "../discovery/handler";
import type { Issuer } from "../discovery/issuer";
import { ENDPOINT_PATHS } from "../discovery/smart-configuration";
import { verifyClientAssertion } from "../token/client-assertion";
import { type PresentedClient, secretsMatch } from "../token/client-auth";
import type { JwksSource } from "../token/jwks-source";
import type { IntrospectFailure } from "./errors";
import { invalidRequest } from "./errors";
import {
  type InspectContext,
  type IntrospectionBody,
  inspectAccessToken,
  inspectToken,
} from "./inspect";
import { readCaller, readIntrospectParameters } from "./request";

/** What an introspection request needs from the server. */
export interface IntrospectContext extends DiscoveryContext, InspectContext {
  readonly features: ReadonlySet<Feature>;
  /** Reads a confidential-asymmetric client's key set from its JWKS URL. */
  readonly jwks: JwksSource;
}

/** The client a launch options registration names, when it registers one. */
interface RegisteredCaller {
  readonly clientId: string;
  readonly auth: ClientAuth;
}

function registeredClient(options: LaunchOptions): RegisteredCaller | undefined {
  const client = options.client;
  return client.mode === "registered"
    ? { clientId: client.clientId, auth: client.auth }
    : undefined;
}

const BEARER_HINT =
  "authorize with Authorization: Bearer and an active access token of this issuer (SMART App Launch 2.2, token-introspection)";

function noCredential(presented: Extract<PresentedClient, { method: "none" }>): IntrospectFailure {
  const description =
    presented.clientId === undefined
      ? `the request carries no credential, and introspection requires one (RFC 7662 §2.1); ${BEARER_HINT}, or with the credential of the confidential client the launch options register`
      : `client_id ${presented.clientId} alone does not authenticate a caller (RFC 7662 §2.1); ${BEARER_HINT}, or with the credential of the confidential client the launch options register`;
  return { kind: "invalid_client", description, challenge: "Bearer" };
}

function clientFailure(presented: PresentedClient, description: string): IntrospectFailure {
  return {
    kind: "invalid_client",
    description,
    challenge: presented.method === "client_secret_basic" ? "Basic" : "Bearer",
  };
}

/**
 * Authenticates a caller that presents a client credential: it must be the confidential client
 * the issuer's launch options register, with the method its type names (SMART App Launch 2.2,
 * Client Authentication); a client assertion's `aud` is the issuer's token endpoint.
 */
async function authenticateCaller(
  presented: PresentedClient,
  options: LaunchOptions,
  issuer: Issuer,
  context: IntrospectContext,
): Promise<Result<void, IntrospectFailure>> {
  if (presented.method === "none") return err(noCredential(presented));
  const registered = registeredClient(options);
  if (registered === undefined || registered.auth.type === "public") {
    // NOTE: RFC 7662 §2.1 and §4: the endpoint requires authentication; a public client has no
    // credential, so it authorizes with its access token instead.
    return err(
      clientFailure(
        presented,
        `the launch options of this issuer register no confidential client, so no client credential is accepted; ${BEARER_HINT}`,
      ),
    );
  }
  if (presented.clientId !== undefined && presented.clientId !== registered.clientId) {
    return err(
      clientFailure(
        presented,
        `client ${presented.clientId} is not the client ${registered.clientId} the launch options of this issuer register`,
      ),
    );
  }
  const auth = registered.auth;
  switch (auth.type) {
    case "confidential-symmetric": {
      if (presented.method !== "client_secret_basic") {
        return err(
          clientFailure(
            presented,
            `client ${registered.clientId} is confidential-symmetric and authenticates with client_secret_basic (an Authorization: Basic header) (SMART App Launch 2.2, client-confidential-symmetric)`,
          ),
        );
      }
      if (presented.bodyClientId !== undefined && presented.bodyClientId !== presented.clientId) {
        return err(
          clientFailure(
            presented,
            `client_id ${presented.bodyClientId} in the form does not match the client ${presented.clientId} of the Authorization header`,
          ),
        );
      }
      if (!secretsMatch(presented.secret, auth.secret)) {
        return err(
          clientFailure(
            presented,
            `the client_secret in the Authorization header is not the secret registered for client ${registered.clientId}`,
          ),
        );
      }
      return ok(undefined);
    }
    case "confidential-asymmetric": {
      if (presented.method !== "private_key_jwt") {
        return err(
          clientFailure(
            presented,
            `client ${registered.clientId} is confidential-asymmetric and authenticates with private_key_jwt (client_assertion and client_assertion_type) (SMART App Launch 2.2, client-confidential-asymmetric)`,
          ),
        );
      }
      // NOTE: RFC 7523 §3: aud identifies the authorization server, and SMART App Launch 2.2,
      // client-confidential-asymmetric, names its token URL; the jti store is the token endpoint's.
      const verified = await verifyClientAssertion(
        presented,
        { clientId: registered.clientId, auth },
        { ...context, tokenEndpoint: `${issuer}${ENDPOINT_PATHS.token_endpoint}` },
      );
      if (verified.ok) return ok(undefined);
      const failure = verified.error;
      if (failure.kind === "oauth" && failure.error === "invalid_request") {
        return err(invalidRequest(failure.description));
      }
      return err(
        clientFailure(
          presented,
          failure.kind === "oauth" ? failure.description : "the client assertion is refused",
        ),
      );
    }
    default: {
      const unreachable: never = auth;
      return unreachable;
    }
  }
}

/**
 * Answers one request to `{iss}/auth/introspect` (RFC 7662; SMART App Launch 2.2,
 * token-introspection).
 *
 * The caller authorizes with an active access token of the same issuer as a `Bearer` token, or
 * authenticates as the confidential client the issuer's launch options register. It may then
 * introspect any access or refresh token issued under that issuer; any other token is
 * `{"active": false}`.
 */
export async function introspect(
  request: Request,
  path: IssuerPath,
  context: IntrospectContext,
): Promise<Result<IntrospectionBody, IntrospectFailure>> {
  if (request.method !== "POST") {
    // NOTE: RFC 7662 §2.1 and §4: the request is a POST, which keeps tokens out of logged URLs.
    return err({ kind: "method", description: "the introspection endpoint answers POST only" });
  }
  const resolved = await resolveIssuerOptions(path, context);
  if (!resolved.ok) {
    return err({
      kind: "no-issuer",
      description: `no issuer at this URL: ${resolved.error.message}`,
    });
  }
  const { issuer, options } = resolved.value;
  const parameters = await readIntrospectParameters(request);
  if (!parameters.ok) return parameters;
  const caller = readCaller(request.headers, parameters.value);
  if (!caller.ok) return caller;
  if (caller.value.kind === "bearer") {
    // NOTE: SMART App Launch 2.2, token-introspection: a bearer token "SHALL be permitted"; it
    // defines no introspection scope, so any active access token of the issuer authorizes the call.
    const authorizing = await inspectAccessToken(caller.value.token, issuer, context);
    if (!authorizing.ok) {
      return err({
        kind: "invalid_token",
        description: `the Bearer access token that authorizes this call is not active: ${authorizing.error}`,
      });
    }
  } else {
    const authenticated = await authenticateCaller(
      caller.value.presented,
      options,
      issuer,
      context,
    );
    if (!authenticated.ok) return authenticated;
  }
  if (parameters.value.token === undefined) {
    return err(invalidRequest("token is required (RFC 7662 §2.1)"));
  }
  return ok(await inspectToken(parameters.value.token, issuer, context));
}
