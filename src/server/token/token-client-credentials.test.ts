// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type CryptoKey, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { AUTH_ORIGIN, directStandaloneInput, T0 } from "../../../tests/fixtures/authorize";
import { backendLaunchInput, TEST_CLIENT_SECRET } from "../../../tests/fixtures/launch-options";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { fixedClock } from "../clock";
import { verifyJwt } from "../jose/jwt";
import { JWT_BEARER_ASSERTION } from "./client-assertion";

const JWKS_URL = "https://app.example.test/jwks.json";
const CLIENT_ID = "bulk-exporter";

type IssuerKind =
  | "backend"
  | "backend-default-lifetime"
  | "public"
  | "symmetric"
  | "asymmetric-interactive";

let h: TokenHarness;
let privateKey: CryptoKey;
const codes = new Map<IssuerKind, string>();

function issuerOf(kind: IssuerKind): string {
  return `${AUTH_ORIGIN}/sim/${codes.get(kind) ?? ""}`;
}

function interactiveWith(clientId: string, auth: Record<string, unknown>) {
  const input = directStandaloneInput();
  const client = input["client"] as Record<string, unknown>;
  return { ...input, client: { ...client, clientId, auth } };
}

beforeAll(async () => {
  h = await createTokenHarness();
  const pair = await generateKeyPair("ES384", { extractable: true });
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "ec-1" };
  h.jwksByUrl.set(JWKS_URL, { keys: [{ ...jwk, kty: "EC" }] });
  const { accessTokenLifetime: _lifetime, ...withoutLifetime } = backendLaunchInput();
  const inputs: Record<IssuerKind, Record<string, unknown>> = {
    backend: { ...backendLaunchInput(), accessTokenLifetime: 120 },
    "backend-default-lifetime": withoutLifetime,
    public: directStandaloneInput(),
    symmetric: interactiveWith(CLIENT_ID, {
      type: "confidential-symmetric",
      secret: TEST_CLIENT_SECRET,
    }),
    "asymmetric-interactive": interactiveWith(CLIENT_ID, {
      type: "confidential-asymmetric",
      jwksUrl: JWKS_URL,
    }),
  };
  for (const [kind, input] of Object.entries(inputs) as [IssuerKind, Record<string, unknown>][]) {
    codes.set(kind, await h.simCode(input));
  }
});

const path = (kind: IssuerKind) => ({ kind: "sim", code: codes.get(kind) ?? "" }) as const;

function assertion(kind: IssuerKind, claims: JWTPayload = {}): Promise<string> {
  return new SignJWT({
    iss: CLIENT_ID,
    sub: CLIENT_ID,
    aud: `${issuerOf(kind)}/auth/token`,
    exp: T0 + 120,
    jti: crypto.randomUUID(),
    ...claims,
  })
    .setProtectedHeader({ alg: "ES384", kid: "ec-1", typ: "JWT" })
    .sign(privateKey);
}

async function form(
  kind: IssuerKind,
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  return {
    grant_type: "client_credentials",
    scope: "system/composition-*.rs",
    client_assertion_type: JWT_BEARER_ASSERTION,
    client_assertion: await assertion(kind),
    ...extra,
  };
}

async function expectError(response: Response, status: number, error: string, about: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body: { error: string; error_description: string } = await response.json();
  expect(body.error).toBe(error);
  expect(body.error_description).toContain(about);
  return body;
}

describe("the client_credentials grant (SMART App Launch 2.2, Backend Services)", () => {
  it("issues an access token for system/ scopes with no refresh token or context", async () => {
    const response = await h.postToken(path("backend"), await form("backend"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
    const body: Record<string, unknown> = await response.json();
    expect(Object.keys(body).sort()).toEqual(["access_token", "expires_in", "scope", "token_type"]);
    expect(body).toMatchObject({
      token_type: "Bearer",
      expires_in: 120,
      scope: "system/composition-*.rs",
    });
  });

  it("signs an RFC 9068 access token whose sub and client_id are the client (RFC 9068 §2.2)", async () => {
    const response = await h.postToken(path("backend"), await form("backend"));
    const body: { access_token: string } = await response.json();
    const issuer = issuerOf("backend");
    const { payload } = await verifyJwt(
      h.signing,
      body.access_token,
      { typ: "at+jwt", issuer, audience: `${issuer}/openehr/rest/v1` },
      fixedClock(T0),
    );
    expect(payload).toMatchObject({
      iss: issuer,
      sub: CLIENT_ID,
      aud: `${issuer}/openehr/rest/v1`,
      client_id: CLIENT_ID,
      scope: "system/composition-*.rs",
      iat: T0,
      exp: T0 + 120,
    });
    expect(typeof payload.jti).toBe("string");
    expect(payload).not.toHaveProperty("auth_time");
    expect(payload).not.toHaveProperty("ehrId");
  });

  it("defaults expires_in to the recommended 300 seconds", async () => {
    const response = await h.postToken(
      path("backend-default-lifetime"),
      await form("backend-default-lifetime"),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ expires_in: 300 });
  });

  it("accepts a client_id that equals the assertion's iss", async () => {
    const response = await h.postToken(
      path("backend"),
      await form("backend", { client_id: CLIENT_ID }),
    );
    expect(response.status).toBe(200);
  });

  it("narrows a scope the registration covers in part and names the grant in scope (RFC 6749 §3.3)", async () => {
    const response = await h.postToken(
      path("backend"),
      await form("backend", { scope: "system/composition-*.cruds system/template-*.r" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ scope: "system/composition-*.rs" });
  });

  it("leaves out a FHIR scope the launcher never grants", async () => {
    const response = await h.postToken(
      path("backend"),
      await form("backend", { scope: "system/Observation.rs system/aql-*.rs" }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ scope: "system/aql-*.rs" });
  });
});

describe("scope refusals in the client_credentials grant", () => {
  it("refuses a missing scope with invalid_scope (RFC 6749 §3.3)", async () => {
    const { scope: _scope, ...rest } = await form("backend");
    await expectError(await h.postToken(path("backend"), rest), 400, "invalid_scope", "scope");
  });

  it.each([
    ["patient/composition-*.rs"],
    ["user/composition-*.rs"],
    ["launch"],
    ["launch/patient"],
    ["openid"],
    ["offline_access"],
  ])("refuses %s with invalid_scope: system/ scopes only", async (scope) => {
    await expectError(
      await h.postToken(
        path("backend"),
        await form("backend", { scope: `system/composition-*.rs ${scope}` }),
      ),
      400,
      "invalid_scope",
      scope,
    );
  });

  it("refuses a malformed scope with invalid_scope", async () => {
    await expectError(
      await h.postToken(
        path("backend"),
        await form("backend", { scope: "system/composition-*.rs  system/aql-*.rs" }),
      ),
      400,
      "invalid_scope",
      "scope",
    );
  });

  it("refuses a request whose scopes the registration does not cover at all", async () => {
    await expectError(
      await h.postToken(path("backend"), await form("backend", { scope: "system/template-*.r" })),
      400,
      "invalid_scope",
      "grants nothing",
    );
  });
});

describe("client authentication in the client_credentials grant (RFC 6749 §4.4.2)", () => {
  it("refuses a request with no client authentication with invalid_client", async () => {
    await expectError(
      await h.postToken(path("backend"), {
        grant_type: "client_credentials",
        scope: "system/composition-*.rs",
        client_id: CLIENT_ID,
      }),
      400,
      "invalid_client",
      "private_key_jwt",
    );
  });

  it("refuses HTTP Basic with 401 invalid_client and a Basic challenge", async () => {
    const response = await h.postToken(
      path("backend"),
      { grant_type: "client_credentials", scope: "system/composition-*.rs" },
      T0,
      { Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:x`).toString("base64")}` },
    );
    await expectError(response, 401, "invalid_client", "private_key_jwt");
    expect(response.headers.get("www-authenticate")).toBe('Basic realm="token"');
  });

  it("refuses an assertion signed for another client with invalid_client", async () => {
    const other = await assertion("backend", { iss: "someone-else", sub: "someone-else" });
    await expectError(
      await h.postToken(path("backend"), await form("backend", { client_assertion: other })),
      400,
      "invalid_client",
      "iss",
    );
  });

  it("refuses a replayed assertion with invalid_client (RFC 7523 §3)", async () => {
    const value = await assertion("backend");
    const first = await h.postToken(
      path("backend"),
      await form("backend", { client_assertion: value }),
    );
    expect(first.status).toBe(200);
    await expectError(
      await h.postToken(path("backend"), await form("backend", { client_assertion: value })),
      400,
      "invalid_client",
      "jti",
    );
  });
});

describe("the client_credentials grant outside a backend-service launch", () => {
  it("refuses it at the plain issuer, whose client is open-mode, with invalid_client", async () => {
    await expectError(
      await h.postToken({ kind: "plain" }, await form("backend")),
      400,
      "invalid_client",
      "open-mode",
    );
  });

  it("refuses it for a registered public client with invalid_client (RFC 6749 §4.4)", async () => {
    await expectError(
      await h.postToken(path("public"), {
        grant_type: "client_credentials",
        scope: "system/composition-*.rs",
        client_id: "my-app",
      }),
      400,
      "invalid_client",
      "confidential clients only",
    );
  });

  it("answers a public client that tried HTTP Basic with 401 and a Basic challenge", async () => {
    const response = await h.postToken(
      path("public"),
      { grant_type: "client_credentials", scope: "system/composition-*.rs" },
      T0,
      { Authorization: `Basic ${Buffer.from("my-app:x").toString("base64")}` },
    );
    await expectError(response, 401, "invalid_client", "confidential clients only");
    expect(response.headers.get("www-authenticate")).toBe('Basic realm="token"');
  });

  it("refuses an authenticated symmetric client with unauthorized_client (RFC 6749 §5.2)", async () => {
    await expectError(
      await h.postToken(
        path("symmetric"),
        { grant_type: "client_credentials", scope: "system/composition-*.rs" },
        T0,
        {
          Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${TEST_CLIENT_SECRET}`).toString("base64")}`,
        },
      ),
      400,
      "unauthorized_client",
      "standalone launch",
    );
  });

  it("refuses a symmetric client with a wrong secret with invalid_client first", async () => {
    const response = await h.postToken(
      path("symmetric"),
      { grant_type: "client_credentials", scope: "system/composition-*.rs" },
      T0,
      { Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:wrong`).toString("base64")}` },
    );
    await expectError(response, 401, "invalid_client", "client_secret");
  });

  it("refuses an authenticated asymmetric client of an interactive launch with unauthorized_client", async () => {
    await expectError(
      await h.postToken(path("asymmetric-interactive"), await form("asymmetric-interactive")),
      400,
      "unauthorized_client",
      "not a backend service",
    );
  });
});
