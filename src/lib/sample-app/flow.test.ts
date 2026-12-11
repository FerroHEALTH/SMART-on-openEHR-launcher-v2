// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { generateKeyPair, SignJWT } from "jose";
import * as oauth from "oauth4webapi";
import { beforeAll, describe, expect, it } from "vitest";
import {
  BASE,
  discoveryDocument,
  json,
  memoryStore,
  ORIGIN,
  routedFetch,
} from "../../../tests/fixtures/sample-app";
import { SAMPLE_APP_CLIENT_ID } from "./config";
import { beginLaunch, completeLaunch, type FlowEnvironment } from "./flow";
import { readSession } from "./storage";

const DISCOVERY = `${ORIGIN}/.well-known/smart-configuration`;
const TOKEN = `${ORIGIN}/auth/token`;
const CALLBACK = `${ORIGIN}/sample-app/callback`;
const EHR = "c89b7177-a5be-41bd-9d4f-92815ff2b310";

let privateKey: CryptoKey;

beforeAll(async () => {
  privateKey = (await generateKeyPair("RS256")).privateKey;
});

function idToken(nonce: string, iss = ORIGIN) {
  return new SignJWT({ nonce })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(iss)
    .setAudience(SAMPLE_APP_CLIENT_ID)
    .setSubject("practitioner-01")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

type TokenAnswer = (body: URLSearchParams, nonce: string) => Response | Promise<Response>;

function environment(token: TokenAnswer = async (_body, nonce) => tokenResponse(nonce)) {
  const store = memoryStore();
  let nonce = "";
  const { fetchImpl, calls } = routedFetch({
    [DISCOVERY]: () => json(discoveryDocument()),
    [TOKEN]: (init) => token(new URLSearchParams(String(init?.body ?? "")), nonce),
  });
  const env: FlowEnvironment = { origin: ORIGIN, fetch: fetchImpl, store };
  return {
    env,
    calls,
    store,
    setNonce: (value: string) => {
      nonce = value;
    },
  };
}

async function tokenResponse(nonce: string) {
  return json(
    {
      access_token: "access-1",
      token_type: "Bearer",
      expires_in: 3600,
      scope: "launch openid user/aql-*.rs",
      id_token: await idToken(nonce),
      ehrId: EHR,
    },
    200,
    { "Cache-Control": "no-store" },
  );
}

/** Starts a launch and returns the authorize URL with its query. */
async function begin(harness: ReturnType<typeof environment>, launch?: string) {
  const result = await beginLaunch({ iss: ORIGIN, launch }, harness.env);
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  const url = new URL(result.value);
  harness.setNonce(url.searchParams.get("nonce") ?? "");
  return url;
}

function callbackOf(query: Record<string, string>): URL {
  return new URL(`${CALLBACK}?${new URLSearchParams(query).toString()}`);
}

describe("beginLaunch (SMART App Launch 2.2, Obtain authorization code)", () => {
  it("builds the authorize URL with PKCE S256, state, aud and the launch value", async () => {
    const harness = environment();
    const url = await begin(harness, "launch-value");
    expect(url.origin + url.pathname).toBe(`${ORIGIN}/auth/authorize`);
    const query = Object.fromEntries(url.searchParams);
    expect(query).toMatchObject({
      response_type: "code",
      client_id: SAMPLE_APP_CLIENT_ID,
      redirect_uri: CALLBACK,
      aud: BASE,
      launch: "launch-value",
      code_challenge_method: "S256",
    });
    expect(query["scope"]?.startsWith("launch ")).toBe(true);
    expect(query["state"]?.length).toBeGreaterThanOrEqual(32);
    expect(query["code_challenge"]).toMatch(/^[\w-]{43}$/);
  });

  it("asks for launch/patient and sends no launch in a standalone launch", async () => {
    const url = await begin(environment());
    expect(url.searchParams.get("launch")).toBeNull();
    expect(url.searchParams.get("scope")?.startsWith("launch/patient ")).toBe(true);
  });

  it("refuses an issuer of another origin before reading anything", async () => {
    const harness = environment();
    const result = await beginLaunch({ iss: "https://elsewhere.example.test" }, harness.env);
    expect(result.ok === false && result.error.kind).toBe("issuer");
    expect(harness.calls).toEqual([]);
  });

  it("passes a discovery problem on", async () => {
    const store = memoryStore();
    const { fetchImpl } = routedFetch({ [DISCOVERY]: () => json({}, 500) });
    const result = await beginLaunch({ iss: ORIGIN }, { origin: ORIGIN, fetch: fetchImpl, store });
    expect(result.ok === false && result.error.kind).toBe("discovery");
  });
});

describe("completeLaunch (RFC 6749 §4.1.2, §4.1.3; RFC 7636 §4.5)", () => {
  it("exchanges the code with the verifier and keeps the token response as sent", async () => {
    let sent = new URLSearchParams();
    const harness = environment(async (body, nonce) => {
      sent = body;
      return tokenResponse(nonce);
    });
    const url = await begin(harness, "launch-value");
    const state = url.searchParams.get("state") ?? "";
    const result = await completeLaunch(callbackOf({ code: "code-1", state }), harness.env);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    expect(sent.get("grant_type")).toBe("authorization_code");
    expect(sent.get("code")).toBe("code-1");
    expect(sent.get("redirect_uri")).toBe(CALLBACK);
    expect(sent.get("client_id")).toBe(SAMPLE_APP_CLIENT_ID);
    expect(await oauth.calculatePKCECodeChallenge(sent.get("code_verifier") ?? "")).toBe(
      url.searchParams.get("code_challenge"),
    );
    expect(result.value.tokenResponse["token_type"]).toBe("Bearer");
    expect(result.value.tokenResponse["ehrId"]).toBe(EHR);
    expect(result.value.accessToken).toBe("access-1");
    expect(result.value.serviceBaseUrl).toBe(BASE);
    expect(readSession(harness.store)).toEqual(result.value);
  });

  it("finishes a launch once: the same callback again has no launch to finish", async () => {
    const harness = environment();
    const state = (await begin(harness)).searchParams.get("state") ?? "";
    await completeLaunch(callbackOf({ code: "c", state }), harness.env);
    const again = await completeLaunch(callbackOf({ code: "c", state }), harness.env);
    expect(again.ok === false && again.error.kind).toBe("no-pending");
  });

  it("refuses a state this tab did not send (RFC 6749 §10.12)", async () => {
    const harness = environment();
    await begin(harness);
    const result = await completeLaunch(callbackOf({ code: "c", state: "forged" }), harness.env);
    expect(result.ok === false && result.error.kind).toBe("no-pending");
    const none = await completeLaunch(callbackOf({ code: "c" }), harness.env);
    expect(none.ok === false && none.error.kind === "no-pending" && none.error.message).toContain(
      "no state",
    );
  });

  it("shows the authorization server's error and description (RFC 6749 §4.1.2.1)", async () => {
    const harness = environment();
    const state = (await begin(harness)).searchParams.get("state") ?? "";
    const result = await completeLaunch(
      callbackOf({ error: "invalid_scope", error_description: "simulated", state }),
      harness.env,
    );
    expect(result).toEqual({
      ok: false,
      error: { kind: "authorization", error: "invalid_scope", description: "simulated" },
    });
  });

  it("shows the token endpoint's error and status (RFC 6749 §5.2)", async () => {
    const harness = environment(() =>
      json({ error: "invalid_client", error_description: "simulated" }, 400),
    );
    const state = (await begin(harness)).searchParams.get("state") ?? "";
    const result = await completeLaunch(callbackOf({ code: "c", state }), harness.env);
    expect(result).toEqual({
      ok: false,
      error: { kind: "token", status: 400, error: "invalid_client", description: "simulated" },
    });
  });

  it("shows a token endpoint's Basic challenge as a token error", async () => {
    const harness = environment(() =>
      json({ error: "invalid_client" }, 401, {
        "WWW-Authenticate": 'Basic realm="token", error="invalid_client"',
      }),
    );
    const state = (await begin(harness)).searchParams.get("state") ?? "";
    const result = await completeLaunch(callbackOf({ code: "c", state }), harness.env);
    expect(result.ok === false && result.error).toMatchObject({
      kind: "token",
      status: 401,
      error: "invalid_client",
    });
  });

  it("refuses an id_token with another nonce (OpenID Connect Core 1.0 §3.1.3.7)", async () => {
    const harness = environment(async () => tokenResponse("another-nonce"));
    const state = (await begin(harness)).searchParams.get("state") ?? "";
    const result = await completeLaunch(callbackOf({ code: "c", state }), harness.env);
    expect(result.ok === false && result.error.kind).toBe("response");
  });

  it("reports a token request that got no answer as a network problem", async () => {
    const harness = environment(() => {
      throw new TypeError("Failed to fetch");
    });
    const state = (await begin(harness)).searchParams.get("state") ?? "";
    const result = await completeLaunch(callbackOf({ code: "c", state }), harness.env);
    expect(result).toEqual({
      ok: false,
      error: { kind: "network", url: TOKEN, message: "Failed to fetch" },
    });
  });
});
