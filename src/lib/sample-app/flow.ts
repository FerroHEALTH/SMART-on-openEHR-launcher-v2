// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import * as oauth from "oauth4webapi";
import { parseStrictJson } from "../json/strict-parse";
import { err, ok, type Result } from "../result";
import {
  checkIssuer,
  isLoopbackHttp,
  SAMPLE_APP_CLIENT_ID,
  sampleAppRedirectUri,
  sampleAppScope,
} from "./config";
import { readDiscovery } from "./discovery";
import { type LaunchProblem, messageOf } from "./problems";
import {
  type KeyValueStore,
  type PendingLaunch,
  type SampleSession,
  savePending,
  saveSession,
  takePending,
} from "./storage";

/** What the flow needs from the browser, passed in so tests can stand in for it. */
export interface FlowEnvironment {
  /** The origin of the launcher that serves the sample app. */
  readonly origin: string;
  readonly fetch: typeof fetch;
  /** The tab's `sessionStorage`. */
  readonly store: KeyValueStore;
}

/** What starts a launch: `iss`, and the `launch` value of an EHR launch. */
export interface LaunchInput {
  readonly iss: string;
  readonly launch?: string | undefined;
}

/**
 * Starts the authorization code flow: reads discovery, keeps a PKCE verifier, `state` and
 * `nonce` for this tab, and returns the authorize URL to navigate to.
 *
 * SMART App Launch 2.2, "Obtain authorization code": PKCE `S256`, an unguessable `state`, `aud`
 * the resource server, and `launch` echoed back in an EHR launch.
 */
export async function beginLaunch(
  input: LaunchInput,
  env: FlowEnvironment,
): Promise<Result<string, LaunchProblem>> {
  const iss = checkIssuer(input.iss, env.origin);
  if (!iss.ok) return err({ kind: "issuer", message: iss.error });
  const discovery = await readDiscovery(iss.value, env.origin, env.fetch);
  if (!discovery.ok) return discovery;
  const found = discovery.value;
  const codeVerifier = oauth.generateRandomCodeVerifier();
  const pending: PendingLaunch = {
    state: oauth.generateRandomState(),
    iss: iss.value,
    clientId: SAMPLE_APP_CLIENT_ID,
    redirectUri: sampleAppRedirectUri(env.origin),
    scope: sampleAppScope(input.launch === undefined ? "standalone" : "ehr"),
    codeVerifier,
    nonce: oauth.generateRandomNonce(),
    authorizationEndpoint: found.authorizationEndpoint,
    tokenEndpoint: found.tokenEndpoint,
    ...(found.jwksUri === undefined ? {} : { jwksUri: found.jwksUri }),
    serviceBaseUrl: found.serviceBaseUrl,
  };
  const url = new URL(found.authorizationEndpoint);
  const query = url.searchParams;
  query.set("response_type", "code");
  query.set("client_id", pending.clientId);
  query.set("redirect_uri", pending.redirectUri);
  query.set("scope", pending.scope);
  query.set("state", pending.state);
  query.set("aud", pending.serviceBaseUrl);
  if (input.launch !== undefined) query.set("launch", input.launch);
  query.set("code_challenge", await oauth.calculatePKCECodeChallenge(codeVerifier));
  query.set("code_challenge_method", "S256");
  query.set("nonce", pending.nonce);
  savePending(env.store, pending);
  return ok(url.toString());
}

function problemOf(thrown: unknown, tokenEndpoint: string): LaunchProblem {
  if (thrown instanceof oauth.AuthorizationResponseError) {
    return { kind: "authorization", error: thrown.error, description: thrown.error_description };
  }
  if (thrown instanceof oauth.ResponseBodyError) {
    return {
      kind: "token",
      status: thrown.status,
      error: thrown.error,
      description: thrown.error_description,
    };
  }
  if (thrown instanceof oauth.WWWAuthenticateChallengeError) {
    const challenge = thrown.cause[0];
    const error = challenge?.parameters.error;
    return {
      kind: "token",
      status: thrown.status,
      error: error ?? `${challenge?.scheme ?? "unknown"} challenge`,
      description: challenge?.parameters.error_description,
    };
  }
  if (thrown instanceof TypeError) {
    return { kind: "network", url: tokenEndpoint, message: thrown.message };
  }
  return { kind: "response", message: messageOf(thrown) };
}

function stringMember(body: Readonly<Record<string, unknown>>, name: string): string | undefined {
  const value = body[name];
  return typeof value === "string" ? value : undefined;
}

/**
 * Finishes the launch at the redirect URI: checks `state`, exchanges the code with the PKCE
 * verifier and keeps the token response for this tab.
 *
 * The `id_token` claims and `nonce` are checked as OpenID Connect Core 1.0 §3.1.3.7 says; the
 * token response is kept as sent, so the page shows what the endpoint answered.
 */
export async function completeLaunch(
  callbackUrl: URL,
  env: FlowEnvironment,
): Promise<Result<SampleSession, LaunchProblem>> {
  const state = callbackUrl.searchParams.get("state") ?? "";
  const pending = takePending(env.store, state);
  if (pending === undefined) {
    return err({
      kind: "no-pending",
      message:
        state === ""
          ? "The answer carries no state, so it cannot belong to a launch of the sample app"
          : "No launch of this tab matches the answer's state: start the launch again from the launcher",
    });
  }
  const as: oauth.AuthorizationServer = {
    issuer: pending.iss,
    authorization_endpoint: pending.authorizationEndpoint,
    token_endpoint: pending.tokenEndpoint,
  };
  const client: oauth.Client = { client_id: pending.clientId };
  let responseText = "";
  const keepText: typeof fetch = async (input, init) => {
    const response = await env.fetch(input, init);
    responseText = await response.clone().text();
    return response;
  };
  try {
    const parameters = oauth.validateAuthResponse(as, client, callbackUrl, pending.state);
    const response = await oauth.authorizationCodeGrantRequest(
      as,
      client,
      oauth.None(),
      parameters,
      pending.redirectUri,
      pending.codeVerifier,
      {
        [oauth.customFetch]: keepText,
        // NOTE: the e2e journeys serve the launcher on http://localhost; any other issuer is https.
        [oauth.allowInsecureRequests]: isLoopbackHttp(new URL(pending.tokenEndpoint)),
      },
    );
    const result = await oauth.processAuthorizationCodeResponse(as, client, response, {
      expectedNonce: pending.nonce,
    });
    const parsed = parseStrictJson(responseText);
    const body: Record<string, unknown> =
      parsed.ok && typeof parsed.value === "object" && parsed.value !== null
        ? { ...parsed.value }
        : { ...result };
    const idToken = stringMember(body, "id_token");
    const session: SampleSession = {
      iss: pending.iss,
      clientId: pending.clientId,
      serviceBaseUrl: pending.serviceBaseUrl,
      ...(pending.jwksUri === undefined ? {} : { jwksUri: pending.jwksUri }),
      tokenResponseText: responseText,
      tokenResponse: body,
      accessToken: result.access_token,
      ...(idToken === undefined ? {} : { idToken }),
    };
    saveSession(env.store, session);
    return ok(session);
  } catch (thrown) {
    return err(problemOf(thrown, pending.tokenEndpoint));
  }
}
