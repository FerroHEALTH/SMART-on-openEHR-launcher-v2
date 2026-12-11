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
  /** The browser's clock in milliseconds since the epoch, as `Date.now` returns it. */
  readonly now: () => number;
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
  const launchType = input.launch === undefined ? "standalone" : "ehr";
  const pending: PendingLaunch = {
    state: oauth.generateRandomState(),
    iss: iss.value,
    clientId: SAMPLE_APP_CLIENT_ID,
    launchType,
    redirectUri: sampleAppRedirectUri(env.origin),
    scope: sampleAppScope(launchType),
    codeVerifier,
    nonce: oauth.generateRandomNonce(),
    authorizationEndpoint: found.authorizationEndpoint,
    tokenEndpoint: found.tokenEndpoint,
    ...(found.jwksUri === undefined ? {} : { jwksUri: found.jwksUri }),
    ...(found.userinfoEndpoint === undefined ? {} : { userinfoEndpoint: found.userinfoEndpoint }),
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

/** Wraps `fetch` so the token response text is kept as the endpoint sent it. */
function keepingText(fetchImpl: typeof fetch) {
  const kept = { text: "" };
  const wrapped: typeof fetch = async (input, init) => {
    const response = await fetchImpl(input, init);
    kept.text = await response.clone().text();
    return response;
  };
  return { kept, wrapped };
}

/** Returns the token response as sent when it parses as a JSON object, else as processed. */
function bodyOf(text: string, processed: oauth.TokenEndpointResponse): Record<string, unknown> {
  const parsed = parseStrictJson(text);
  return parsed.ok && typeof parsed.value === "object" && parsed.value !== null
    ? { ...parsed.value }
    : { ...processed };
}

/** What a session keeps that no token response changes. */
type SessionBase = Pick<
  SampleSession,
  | "iss"
  | "clientId"
  | "launchType"
  | "serviceBaseUrl"
  | "tokenEndpoint"
  | "jwksUri"
  | "userinfoEndpoint"
>;

/**
 * Builds the session from one token response; a token the response leaves out stays as the
 * previous response gave it (SMART App Launch 2.2, "Refresh access token": a new refresh token
 * replaces the old one).
 */
function sessionOf(
  base: SessionBase,
  grant: SampleSession["grant"],
  text: string,
  processed: oauth.TokenEndpointResponse,
  env: FlowEnvironment,
  previous?: SampleSession,
): SampleSession {
  const body = bodyOf(text, processed);
  const idToken = stringMember(body, "id_token") ?? previous?.idToken;
  const refreshToken = stringMember(body, "refresh_token") ?? previous?.refreshToken;
  return {
    iss: base.iss,
    clientId: base.clientId,
    launchType: base.launchType,
    serviceBaseUrl: base.serviceBaseUrl,
    tokenEndpoint: base.tokenEndpoint,
    ...(base.jwksUri === undefined ? {} : { jwksUri: base.jwksUri }),
    ...(base.userinfoEndpoint === undefined ? {} : { userinfoEndpoint: base.userinfoEndpoint }),
    grant,
    receivedAt: Math.floor(env.now() / 1000),
    tokenResponseText: text,
    tokenResponse: body,
    accessToken: processed.access_token,
    ...(idToken === undefined ? {} : { idToken }),
    ...(refreshToken === undefined ? {} : { refreshToken }),
  };
}

/** The request options of a token request: the kept text, and plain HTTP on loopback only. */
function tokenRequestOptions(tokenEndpoint: string, wrapped: typeof fetch) {
  return {
    [oauth.customFetch]: wrapped,
    // NOTE: the e2e journeys serve the launcher on http://localhost; any other issuer is https.
    [oauth.allowInsecureRequests]: isLoopbackHttp(new URL(tokenEndpoint)),
  };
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
  const { kept, wrapped } = keepingText(env.fetch);
  try {
    const parameters = oauth.validateAuthResponse(as, client, callbackUrl, pending.state);
    const response = await oauth.authorizationCodeGrantRequest(
      as,
      client,
      oauth.None(),
      parameters,
      pending.redirectUri,
      pending.codeVerifier,
      tokenRequestOptions(pending.tokenEndpoint, wrapped),
    );
    const result = await oauth.processAuthorizationCodeResponse(as, client, response, {
      expectedNonce: pending.nonce,
    });
    const session = sessionOf(pending, "authorization_code", kept.text, result, env);
    saveSession(env.store, session);
    return ok(session);
  } catch (thrown) {
    return err(problemOf(thrown, pending.tokenEndpoint));
  }
}

/**
 * Runs the refresh grant with the session's refresh token and keeps the new token response
 * (RFC 6749 §6; SMART App Launch 2.2, "Refresh access token").
 *
 * The sample app is a public client, so it sends its `client_id` and no credential.
 */
export async function refreshSession(
  session: SampleSession,
  env: FlowEnvironment,
): Promise<Result<SampleSession, LaunchProblem>> {
  if (session.refreshToken === undefined) {
    return err({
      kind: "response",
      message: "The app holds no refresh_token: no token response has carried one",
    });
  }
  const as: oauth.AuthorizationServer = {
    issuer: session.iss,
    token_endpoint: session.tokenEndpoint,
  };
  const client: oauth.Client = { client_id: session.clientId };
  const { kept, wrapped } = keepingText(env.fetch);
  try {
    const response = await oauth.refreshTokenGrantRequest(
      as,
      client,
      oauth.None(),
      session.refreshToken,
      tokenRequestOptions(session.tokenEndpoint, wrapped),
    );
    const result = await oauth.processRefreshTokenResponse(as, client, response);
    const refreshed = sessionOf(session, "refresh_token", kept.text, result, env, session);
    saveSession(env.store, refreshed);
    return ok(refreshed);
  } catch (thrown) {
    return err(problemOf(thrown, session.tokenEndpoint));
  }
}
