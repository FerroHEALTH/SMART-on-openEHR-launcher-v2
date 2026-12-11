// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import { alterPart } from "../../../tests/fixtures/alter";
import {
  AUTH_ORIGIN,
  directStandaloneInput,
  getRequest,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "../../../tests/fixtures/authorize";
import { TEST_CLIENT_SECRET } from "../../../tests/fixtures/launch-options";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { fixedClock } from "../clock";
import { seal } from "../jose/seal";
import { toTokenResponse } from "./response";
import { token } from "./token";

let h: TokenHarness;
let simCode: string;
let issuer: string;
let challenge: string;

beforeAll(async () => {
  h = await createTokenHarness();
  challenge = await s256(VERIFIER);
  simCode = await h.simCode(directStandaloneInput());
  issuer = `${AUTH_ORIGIN}/sim/${simCode}`;
});

const sim = () => ({ kind: "sim", code: simCode }) as const;

async function code(at = T0, scope = "launch/patient offline_access patient/composition-*.rs") {
  return h.codeFor(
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
    at,
  );
}

const exchange = (value: string, extra: Record<string, string> = {}) => ({
  grant_type: "authorization_code",
  code: value,
  redirect_uri: REDIRECT_URI,
  code_verifier: VERIFIER,
  client_id: "my-app",
  ...extra,
});

async function expectError(response: Response, status: number, error: string, about: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("pragma")).toBe("no-cache");
  const body: { error: string; error_description: string } = await response.json();
  expect(body.error).toBe(error);
  expect(body.error_description).toContain(about);
  return body;
}

describe("the authorization code is single use and short-lived (RFC 6749 §4.1.2)", () => {
  it("refuses a code used twice with invalid_grant", async () => {
    const value = await code();
    expect((await h.postToken(sim(), exchange(value))).status).toBe(200);
    await expectError(
      await h.postToken(sim(), exchange(value)),
      400,
      "invalid_grant",
      "already used",
    );
  });

  it("revokes the refresh tokens of a code used twice", async () => {
    const value = await code();
    const first: { refresh_token: string } = await (
      await h.postToken(sim(), exchange(value))
    ).json();
    await h.postToken(sim(), exchange(value));
    await expectError(
      await h.postToken(sim(), { grant_type: "refresh_token", refresh_token: first.refresh_token }),
      400,
      "invalid_grant",
      "revoked family",
    );
  });

  it("accepts a code one second before its 60-second expiry", async () => {
    const value = await code();
    expect((await h.postToken(sim(), exchange(value), T0 + 59)).status).toBe(200);
  });

  it("refuses a code at its expiry with invalid_grant (RFC 7519 §4.1.4)", async () => {
    const value = await code();
    await expectError(
      await h.postToken(sim(), exchange(value), T0 + 60),
      400,
      "invalid_grant",
      "expired",
    );
  });

  it("refuses an altered code", async () => {
    const value = await code();
    const altered = alterPart(value, 4);
    await expectError(
      await h.postToken(sim(), exchange(altered)),
      400,
      "invalid_grant",
      "code is refused",
    );
  });

  it("refuses a sealed artefact of another typ as a code (RFC 8725 §3.11)", async () => {
    const other = await seal(
      h.sealing,
      { typ: "refresh+jwe", claims: {}, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    await expectError(await h.postToken(sim(), exchange(other)), 400, "invalid_grant", "typ");
  });

  it("refuses a code presented under another issuer", async () => {
    await expectError(
      await h.postToken({ kind: "plain" }, exchange(await code())),
      400,
      "invalid_grant",
      "another issuer",
    );
  });
});

describe("the code is bound to its client, redirect_uri and PKCE verifier", () => {
  it("refuses a redirect_uri that differs from the authorization request (RFC 6749 §4.1.3)", async () => {
    await expectError(
      await h.postToken(
        sim(),
        exchange(await code(), { redirect_uri: "https://app.example.test/cb?tenant=a" }),
      ),
      400,
      "invalid_grant",
      "redirect_uri",
    );
  });

  it("refuses a missing redirect_uri with invalid_request", async () => {
    const form = exchange(await code());
    const { redirect_uri: _omit, ...rest } = form;
    await expectError(await h.postToken(sim(), rest), 400, "invalid_request", "redirect_uri");
  });

  it("refuses another client_id with invalid_grant (RFC 6749 §5.2)", async () => {
    await expectError(
      await h.postToken(sim(), exchange(await code(), { client_id: "other-app" })),
      400,
      "invalid_grant",
      "client_id",
    );
  });

  it("refuses a public client without client_id (SMART App Launch 2.2, Obtain access token)", async () => {
    const { client_id: _omit, ...rest } = exchange(await code());
    await expectError(await h.postToken(sim(), rest), 400, "invalid_request", "client_id");
  });

  it("refuses a code_verifier that does not match the challenge (RFC 7636 §4.6)", async () => {
    await expectError(
      await h.postToken(sim(), exchange(await code(), { code_verifier: "x".repeat(43) })),
      400,
      "invalid_grant",
      "code_verifier does not match code_challenge",
    );
  });

  it("refuses a missing code_verifier with invalid_request (RFC 7636 §4.5)", async () => {
    const { code_verifier: _omit, ...rest } = exchange(await code());
    await expectError(await h.postToken(sim(), rest), 400, "invalid_request", "code_verifier");
  });

  it("keeps a code usable after a refused attempt, so a wrong verifier does not burn it", async () => {
    const value = await code();
    await h.postToken(sim(), exchange(value, { code_verifier: "y".repeat(43) }));
    expect((await h.postToken(sim(), exchange(value))).status).toBe(200);
  });

  it("refuses a missing code with invalid_request", async () => {
    const { code: _omit, ...rest } = exchange("unused");
    await expectError(await h.postToken(sim(), rest), 400, "invalid_request", "code is required");
  });
});

describe("client authentication at the token endpoint", () => {
  it("refuses a public client that sends HTTP Basic with 401 and a Basic challenge (RFC 6749 §5.2)", async () => {
    const basic = Buffer.from(`my-app:${TEST_CLIENT_SECRET}`).toString("base64");
    const { client_id: _omit, ...rest } = exchange(await code());
    const response = await h.postToken(sim(), rest, T0, { Authorization: `Basic ${basic}` });
    expect(response.headers.get("www-authenticate")).toBe('Basic realm="token"');
    const body = await expectError(response, 401, "invalid_client", "public client");
    expect(JSON.stringify(body)).not.toContain(TEST_CLIENT_SECRET);
  });

  it("refuses a public client that sends client_secret with 400 invalid_client", async () => {
    const response = await h.postToken(
      sim(),
      exchange(await code(), { client_secret: TEST_CLIENT_SECRET }),
    );
    expect(response.headers.get("www-authenticate")).toBeNull();
    const body = await expectError(response, 400, "invalid_client", "public client");
    expect(JSON.stringify(body)).not.toContain(TEST_CLIENT_SECRET);
  });

  it("refuses two authentication methods in one request (RFC 6749 §2.3)", async () => {
    const basic = Buffer.from(`my-app:${TEST_CLIENT_SECRET}`).toString("base64");
    await expectError(
      await h.postToken(sim(), exchange(await code(), { client_secret: "s" }), T0, {
        Authorization: `Basic ${basic}`,
      }),
      400,
      "invalid_request",
      "one method",
    );
  });
});

describe("the token request itself (RFC 6749 §3.2, §5.2)", () => {
  it("refuses a missing grant_type with invalid_request", async () => {
    await expectError(await h.postToken(sim(), {}), 400, "invalid_request", "grant_type");
  });

  it.each([
    ["password"],
    ["implicit"],
    ["client_credentials"],
    ["urn:ietf:params:oauth:grant-type:jwt-bearer"],
  ])("refuses grant_type %s with unsupported_grant_type", async (grantType) => {
    await expectError(
      await h.postToken(sim(), { grant_type: grantType }),
      400,
      "unsupported_grant_type",
      grantType,
    );
  });

  it("refuses a repeated parameter with invalid_request", async () => {
    const request = new Request(`${issuer}/auth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=authorization_code&code=a&code=b",
    });
    await expectError(
      toTokenResponse(await token(request, sim(), h.tokenContext())),
      400,
      "invalid_request",
      "code is sent more than once",
    );
  });

  it("refuses a JSON body with invalid_request naming the media type", async () => {
    const request = new Request(`${issuer}/auth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant_type: "authorization_code" }),
    });
    await expectError(
      toTokenResponse(await token(request, sim(), h.tokenContext())),
      400,
      "invalid_request",
      "application/x-www-form-urlencoded",
    );
  });

  it("refuses a body over 16 KiB with invalid_request", async () => {
    await expectError(
      await h.postToken(sim(), { grant_type: "authorization_code", code: "a".repeat(17_000) }),
      400,
      "invalid_request",
      "over the limit",
    );
  });

  it("answers a GET with 405 and Allow: POST (RFC 6749 §3.2)", async () => {
    const response = toTokenResponse(
      await token(new Request(`${issuer}/auth/token`), sim(), h.tokenContext()),
    );
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
  });

  it("answers 404 under a /sim/{code} the launcher did not seal, as discovery does", async () => {
    const response = await h.postToken(
      { kind: "sim", code: "eyJhbGciOiJkaXIifQ..aXY.Y2lwaGVy.dGFn" },
      { grant_type: "authorization_code" },
    );
    await expectError(response, 404, "invalid_request", "no issuer at this URL");
  });
});
