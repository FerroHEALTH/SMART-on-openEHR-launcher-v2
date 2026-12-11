// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { decodeJwt } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import {
  AUTH_ORIGIN,
  directEhrInput,
  directStandaloneInput,
  getRequest,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "../../../tests/fixtures/authorize";
import { EHR_1 } from "../../../tests/fixtures/launch-options";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { fixedClock } from "../clock";
import { seal } from "../jose/seal";
import { OFFLINE_REFRESH_LIFETIME_SECONDS, ONLINE_REFRESH_LIFETIME_SECONDS } from "./refresh-token";

let h: TokenHarness;
let simCode: string;
let issuer: string;
let challenge: string;

const GRANTED = "launch/patient offline_access patient/composition-*.rs patient/aql-*.rs";

beforeAll(async () => {
  h = await createTokenHarness();
  challenge = await s256(VERIFIER);
  simCode = await h.simCode(directStandaloneInput());
  issuer = `${AUTH_ORIGIN}/sim/${simCode}`;
});

const sim = () => ({ kind: "sim", code: simCode }) as const;

interface Tokens {
  access_token: string;
  refresh_token: string;
  scope: string;
  [member: string]: unknown;
}

async function tokens(scope = GRANTED): Promise<Tokens> {
  const code = await h.codeFor(
    getRequest(`${issuer}/auth/authorize`, {
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope,
      state: "st",
      aud: issuer,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }),
    sim(),
  );
  const response = await h.postToken(sim(), {
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: VERIFIER,
    client_id: "my-app",
  });
  return response.json();
}

const refreshWith = (token: string, extra: Record<string, string> = {}, at = T0 + 10) =>
  h.postToken(sim(), { grant_type: "refresh_token", refresh_token: token, ...extra }, at);

async function expectError(response: Response, error: string, about: string) {
  expect(response.status).toBe(400);
  const body: { error: string; error_description: string } = await response.json();
  expect(body.error).toBe(error);
  expect(body.error_description).toContain(about);
}

describe("refresh (SMART App Launch 2.2, Refresh access token; RFC 6749 §6)", () => {
  it("issues a new access token and a new refresh token with the same context", async () => {
    const first = await tokens();
    const response = await refreshWith(first.refresh_token, { client_id: "my-app" });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body: Tokens = await response.json();
    expect(body).toMatchObject({
      token_type: "Bearer",
      expires_in: 3600,
      scope: GRANTED,
      ehrId: EHR_1,
      need_patient_banner: true,
      smart_style_url: `${AUTH_ORIGIN}/smart-style/v1.json`,
    });
    expect(body.refresh_token).not.toBe(first.refresh_token);
    expect(body).not.toHaveProperty("id_token");
    expect(decodeJwt(body.access_token)).toMatchObject({ iat: T0 + 10, ehrId: EHR_1 });
  });

  it("accepts a public client's refresh without client_id (RFC 6749 §3.2.1)", async () => {
    expect((await refreshWith((await tokens()).refresh_token)).status).toBe(200);
  });

  it("narrows the access token to fewer scopes when asked (decision S6)", async () => {
    const first = await tokens();
    const body: Tokens = await (
      await refreshWith(first.refresh_token, { scope: "patient/composition-*.r" })
    ).json();
    expect(body.scope).toBe("patient/composition-*.r");
    expect(decodeJwt(body.access_token)["scope"]).toBe("patient/composition-*.r");
  });

  it("keeps the original scope in the rotated refresh token (RFC 6749 §6: identical scope)", async () => {
    const first = await tokens();
    const narrowed: Tokens = await (
      await refreshWith(first.refresh_token, { scope: "patient/aql-*.r" })
    ).json();
    const again: Tokens = await (await refreshWith(narrowed.refresh_token, {}, T0 + 20)).json();
    expect(again.scope).toBe(GRANTED);
  });

  it("refuses a scope the original grant does not cover with invalid_scope", async () => {
    await expectError(
      await refreshWith((await tokens()).refresh_token, { scope: "patient/composition-*.crud" }),
      "invalid_scope",
      "patient/composition-*.crud",
    );
  });

  it("refuses a scope the original grant never named with invalid_scope", async () => {
    await expectError(
      await refreshWith((await tokens()).refresh_token, { scope: "user/composition-*.r" }),
      "invalid_scope",
      "user/composition-*.r",
    );
  });

  it("refuses a malformed scope with invalid_scope", async () => {
    await expectError(
      await refreshWith((await tokens()).refresh_token, { scope: "patient/composition-*.sr" }),
      "invalid_scope",
      "patient/composition-*.sr",
    );
  });

  it("refuses another client_id with invalid_grant", async () => {
    await expectError(
      await refreshWith((await tokens()).refresh_token, { client_id: "other-app" }),
      "invalid_grant",
      "client_id",
    );
  });

  it("refuses a missing refresh_token with invalid_request", async () => {
    await expectError(
      await h.postToken(sim(), { grant_type: "refresh_token" }),
      "invalid_request",
      "refresh_token is required",
    );
  });

  it("refuses a refresh token under another issuer", async () => {
    const first = await tokens();
    await expectError(
      await h.postToken(
        { kind: "plain" },
        { grant_type: "refresh_token", refresh_token: first.refresh_token },
        T0 + 10,
      ),
      "invalid_grant",
      "another issuer",
    );
  });

  it("refuses a sealed artefact of another typ as a refresh token (RFC 8725 §3.11)", async () => {
    const other = await seal(
      h.sealing,
      { typ: "code+jwe", claims: {}, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    await expectError(await refreshWith(other), "invalid_grant", "typ");
  });

  it("refuses a code as a refresh token", async () => {
    const first = await tokens();
    await expectError(await refreshWith(first.access_token), "invalid_grant", "refresh_token");
  });
});

describe("refresh rotation and family revocation (RFC 9700 §4.14.2)", () => {
  it("refuses a spent refresh token with invalid_grant", async () => {
    const first = await tokens();
    expect((await refreshWith(first.refresh_token)).status).toBe(200);
    await expectError(await refreshWith(first.refresh_token), "invalid_grant", "already used");
  });

  it("revokes the whole family when a spent refresh token is presented again", async () => {
    const first = await tokens();
    const second: Tokens = await (await refreshWith(first.refresh_token)).json();
    await refreshWith(first.refresh_token);
    await expectError(
      await refreshWith(second.refresh_token, {}, T0 + 30),
      "invalid_grant",
      "revoked family",
    );
  });

  it("leaves another family alone", async () => {
    const first = await tokens();
    const other = await tokens();
    await refreshWith(first.refresh_token);
    await refreshWith(first.refresh_token);
    expect((await refreshWith(other.refresh_token)).status).toBe(200);
  });
});

describe("refresh token lifetimes (decision D4)", () => {
  /** Tokens of an embedded launch at the plain issuer, whose options code cannot expire first. */
  async function ehrTokens(scope: string): Promise<Tokens> {
    const input = directEhrInput();
    const client = input["client"] as Record<string, unknown>;
    const launch = await h.launchValue({
      ...input,
      client: {
        ...client,
        scope: `${String(client["scope"])} online_access`,
        auth: { type: "public" },
      },
    });
    const code = await h.codeFor(
      getRequest(`${AUTH_ORIGIN}/auth/authorize`, {
        response_type: "code",
        client_id: "my-app",
        redirect_uri: REDIRECT_URI,
        scope,
        state: "st",
        aud: AUTH_ORIGIN,
        launch,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }),
      { kind: "plain" },
    );
    const response = await h.postToken(
      { kind: "plain" },
      {
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "my-app",
      },
    );
    return response.json();
  }

  const refreshPlain = (token: string, at: number) =>
    h.postToken({ kind: "plain" }, { grant_type: "refresh_token", refresh_token: token }, at);

  it("accepts an offline refresh token one second before 30 days", async () => {
    const first = await ehrTokens("launch offline_access patient/composition-*.r");
    const at = T0 + OFFLINE_REFRESH_LIFETIME_SECONDS - 1;
    expect((await refreshPlain(first.refresh_token, at)).status).toBe(200);
  });

  it("refuses an offline refresh token at 30 days with invalid_grant", async () => {
    const first = await ehrTokens("launch offline_access patient/composition-*.r");
    await expectError(
      await refreshPlain(first.refresh_token, T0 + OFFLINE_REFRESH_LIFETIME_SECONDS),
      "invalid_grant",
      "expired",
    );
  });

  it("accepts an online refresh token one second before 8 hours", async () => {
    const first = await ehrTokens("launch online_access patient/composition-*.r");
    const at = T0 + ONLINE_REFRESH_LIFETIME_SECONDS - 1;
    expect((await refreshPlain(first.refresh_token, at)).status).toBe(200);
  });

  it("refuses an online refresh token at 8 hours with invalid_grant", async () => {
    const first = await ehrTokens("launch online_access patient/composition-*.r");
    await expectError(
      await refreshPlain(first.refresh_token, T0 + ONLINE_REFRESH_LIFETIME_SECONDS),
      "invalid_grant",
      "expired",
    );
  });

  it("restarts the lifetime at every rotation (since last use)", async () => {
    const first = await ehrTokens("launch online_access patient/composition-*.r");
    const later = T0 + ONLINE_REFRESH_LIFETIME_SECONDS - 1;
    const second: Tokens = await (await refreshPlain(first.refresh_token, later)).json();
    expect((await refreshPlain(second.refresh_token, later + 3600)).status).toBe(200);
  });

  it("issues no refresh token without offline_access or online_access", async () => {
    const body = await tokens("launch/patient patient/composition-*.rs");
    expect(body).not.toHaveProperty("refresh_token");
  });
});
