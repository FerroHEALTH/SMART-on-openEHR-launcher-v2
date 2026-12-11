// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type CryptoKey, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { AUTH_ORIGIN, directStandaloneInput, T0 } from "../../../tests/fixtures/authorize";
import { backendLaunchInput, TEST_CLIENT_SECRET } from "../../../tests/fixtures/launch-options";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { toErrorDescription } from "../authorize/outcome";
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
  | "asymmetric-interactive"
  | "backend-rfc10070"
  | "backend-smart-2.2";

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

function backendWithAudience(assertionAudience: string) {
  const input = backendLaunchInput();
  const client = input["client"] as Record<string, unknown>;
  const auth = client["auth"] as Record<string, unknown>;
  return { ...input, client: { ...client, auth: { ...auth, assertionAudience } } };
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
    "backend-rfc10070": backendWithAudience("rfc10070"),
    "backend-smart-2.2": backendWithAudience("smart-2.2"),
  };
  for (const [kind, input] of Object.entries(inputs) as [IssuerKind, Record<string, unknown>][]) {
    codes.set(kind, await h.simCode(input));
  }
});

const path = (kind: IssuerKind) => ({ kind: "sim", code: codes.get(kind) ?? "" }) as const;

function assertion(kind: IssuerKind, claims: JWTPayload = {}, typ = "JWT"): Promise<string> {
  return new SignJWT({
    iss: CLIENT_ID,
    sub: CLIENT_ID,
    aud: `${issuerOf(kind)}/auth/token`,
    exp: T0 + 120,
    jti: crypto.randomUUID(),
    ...claims,
  })
    .setProtectedHeader({ alg: "ES384", kid: "ec-1", typ })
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

async function expectExact(
  response: Response,
  status: number,
  error: string,
  description: string,
  challenge: string | null = null,
) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("www-authenticate")).toBe(challenge);
  // NOTE: RFC 6749 §5.2 keeps error_description to %x20-21 / %x23-5B / %x5D-7E, so the section
  // sign arrives percent-encoded.
  expect(await response.json()).toEqual({
    error,
    error_description: toErrorDescription(description),
  });
}

describe("the client assertion methods in the client_credentials grant (RFC 7521 §4.2, §4.2.1)", () => {
  const grant = { grant_type: "client_credentials", scope: "system/composition-*.rs" };

  it("refuses an assertion without client_assertion_type with 400 invalid_client", async () => {
    const response = await h.postToken(path("backend"), {
      ...grant,
      client_assertion: await assertion("backend"),
    });
    await expectExact(
      response,
      400,
      "invalid_client",
      `client_assertion_type is required with client_assertion; send ${JWT_BEARER_ASSERTION} (RFC 7521 section 4.2, RFC 7523 section 2.2)`,
    );
  });

  it("refuses client_assertion_type without client_assertion with 400 invalid_client", async () => {
    const response = await h.postToken(path("backend"), {
      ...grant,
      client_assertion_type: JWT_BEARER_ASSERTION,
    });
    await expectExact(
      response,
      400,
      "invalid_client",
      "client_assertion_type is sent without client_assertion; send the signed JWT as client_assertion (RFC 7521 section 4.2)",
    );
  });

  it("refuses an assertion with client_secret with 400 invalid_client", async () => {
    const response = await h.postToken(
      path("backend"),
      await form("backend", { client_secret: "s" }),
    );
    await expectExact(
      response,
      400,
      "invalid_client",
      "the request authenticates the client with client_secret and client_assertion; use one method (RFC 6749 section 2.3, RFC 7521 section 4.2.1)",
    );
  });

  it("refuses an assertion with HTTP Basic with 401 invalid_client and a Basic challenge", async () => {
    const response = await h.postToken(path("backend"), await form("backend"), T0, {
      Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:x`).toString("base64")}`,
    });
    await expectExact(
      response,
      401,
      "invalid_client",
      "the request authenticates the client with the Authorization header and client_assertion; use one method (RFC 6749 section 2.3, RFC 7521 section 4.2.1)",
      'Basic realm="token"',
    );
  });
});

describe("the client assertion audience of a backend service (decision T10; RFC 10070 §4)", () => {
  const iss = (kind: IssuerKind) => issuerOf(kind);
  const token = (kind: IssuerKind) => `${issuerOf(kind)}/auth/token`;

  it.each<[IssuerKind, string, (kind: IssuerKind) => string | string[], string]>([
    ["backend", "the issuer by default", iss, "JWT"],
    ["backend", "the token URL by default", token, "JWT"],
    ["backend-rfc10070", "the issuer", iss, "client-authentication+jwt"],
    ["backend-smart-2.2", "the token URL", token, "JWT"],
  ])("%s issues a token for %s as aud", async (kind, _, aud, typ) => {
    const value = await assertion(kind, { aud: aud(kind) }, typ);
    const response = await h.postToken(path(kind), await form(kind, { client_assertion: value }));
    expect(response.status).toBe(200);
  });

  it.each<
    [
      IssuerKind,
      string,
      (kind: IssuerKind) => string | string[],
      string,
      (kind: IssuerKind) => string,
    ]
  >([
    [
      "backend",
      "an aud array of two values",
      (k) => [iss(k), token(k)],
      "JWT",
      () =>
        "client_assertion aud holds 2 values; it must hold exactly one (RFC 10070 section 4; SMART App Launch 2.2)",
    ],
    [
      "backend",
      "an aud that is neither value",
      () => AUTH_ORIGIN,
      "JWT",
      (k) =>
        `client_assertion aud is ${AUTH_ORIGIN}; it must be the issuer ${iss(k)} (RFC 10070 section 4) or the token endpoint ${token(k)} (SMART App Launch 2.2, client-confidential-asymmetric)`,
    ],
    [
      "backend-rfc10070",
      "the token URL",
      token,
      "JWT",
      (k) =>
        `client_assertion aud is the token endpoint ${token(k)}; this launch follows RFC 10070 section 4, which requires the issuer ${iss(k)} as the sole audience and forbids the token endpoint URL`,
    ],
    [
      "backend-smart-2.2",
      "the issuer",
      iss,
      "JWT",
      (k) =>
        `client_assertion aud is the issuer ${iss(k)}; this launch follows SMART App Launch 2.2 (client-confidential-asymmetric), which requires the token endpoint ${token(k)}`,
    ],
    [
      "backend-smart-2.2",
      "typ client-authentication+jwt with the token URL",
      token,
      "client-authentication+jwt",
      (k) =>
        `client_assertion typ client-authentication+jwt declares RFC 10070, whose aud is the issuer ${iss(k)}, not the token endpoint ${token(k)} (RFC 10070 section 4)`,
    ],
  ])("%s refuses %s with 400 invalid_client", async (kind, _, aud, typ, description) => {
    const value = await assertion(kind, { aud: aud(kind) }, typ);
    const response = await h.postToken(path(kind), await form(kind, { client_assertion: value }));
    await expectExact(response, 400, "invalid_client", description(kind));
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
