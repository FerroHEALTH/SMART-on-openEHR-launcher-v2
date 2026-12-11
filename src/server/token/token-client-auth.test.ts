// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type CryptoKey, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
import { captureStderr } from "../../../tests/fixtures/log-capture";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { toErrorDescription } from "../authorize/outcome";
import { JWT_BEARER_ASSERTION } from "./client-assertion";

const JWKS_URL = "https://app.example.test/jwks.json";

let h: TokenHarness;
let challenge: string;
let privateKey: CryptoKey;
type IssuerKind = "symmetric" | "asymmetric" | "inline" | "rfc10070" | "smart-2.2";

const issuers: Record<IssuerKind, { code: string; iss: string }> = {
  symmetric: { code: "", iss: "" },
  asymmetric: { code: "", iss: "" },
  inline: { code: "", iss: "" },
  rfc10070: { code: "", iss: "" },
  "smart-2.2": { code: "", iss: "" },
};

function withAuth(auth: Record<string, unknown>): Record<string, unknown> {
  const input = directStandaloneInput();
  const client = input["client"] as Record<string, unknown>;
  return { ...input, client: { ...client, auth } };
}

beforeAll(async () => {
  h = await createTokenHarness();
  challenge = await s256(VERIFIER);
  const pair = await generateKeyPair("ES384", { extractable: true });
  privateKey = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "ec-1" };
  h.jwksByUrl.set(JWKS_URL, { keys: [{ ...jwk, kty: "EC" }] });
  const inputs = {
    symmetric: withAuth({ type: "confidential-symmetric", secret: TEST_CLIENT_SECRET }),
    asymmetric: withAuth({ type: "confidential-asymmetric", jwksUrl: JWKS_URL }),
    inline: withAuth({ type: "confidential-asymmetric", jwks: { keys: [jwk] } }),
    rfc10070: withAuth({
      type: "confidential-asymmetric",
      jwksUrl: JWKS_URL,
      assertionAudience: "rfc10070",
    }),
    "smart-2.2": withAuth({
      type: "confidential-asymmetric",
      jwksUrl: JWKS_URL,
      assertionAudience: "smart-2.2",
    }),
  };
  for (const kind of ["symmetric", "asymmetric", "inline", "rfc10070", "smart-2.2"] as const) {
    const code = await h.simCode(inputs[kind]);
    issuers[kind] = { code, iss: `${AUTH_ORIGIN}/sim/${code}` };
  }
});

const path = (kind: keyof typeof issuers) => ({ kind: "sim", code: issuers[kind].code }) as const;

async function code(kind: keyof typeof issuers): Promise<string> {
  const { iss } = issuers[kind];
  return h.codeFor(
    getRequest(`${iss}/auth/authorize`, {
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope: "launch/patient offline_access patient/composition-*.rs",
      state: "st",
      aud: iss,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }),
    path(kind),
  );
}

const exchange = (value: string, extra: Record<string, string> = {}) => ({
  grant_type: "authorization_code",
  code: value,
  redirect_uri: REDIRECT_URI,
  code_verifier: VERIFIER,
  ...extra,
});

const basic = (id: string, secret: string) => ({
  Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
});

function assertion(
  kind: keyof typeof issuers,
  claims: JWTPayload = {},
  typ = "JWT",
): Promise<string> {
  return new SignJWT({
    iss: "my-app",
    sub: "my-app",
    aud: `${issuers[kind].iss}/auth/token`,
    exp: T0 + 120,
    jti: crypto.randomUUID(),
    ...claims,
  })
    .setProtectedHeader({ alg: "ES384", kid: "ec-1", typ })
    .sign(privateKey);
}

const assertionForm = (value: string) => ({
  client_assertion_type: JWT_BEARER_ASSERTION,
  client_assertion: value,
});

async function expectError(response: Response, status: number, error: string, about: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body: { error: string; error_description: string } = await response.json();
  expect(body.error).toBe(error);
  expect(body.error_description).toContain(about);
  return body;
}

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

describe("a confidential-symmetric client (SMART App Launch 2.2, client-confidential-symmetric)", () => {
  it("exchanges a code with client_secret_basic and refreshes with it again (RFC 6749 §6)", async () => {
    const response = await h.postToken(
      path("symmetric"),
      exchange(await code("symmetric")),
      T0,
      basic("my-app", TEST_CLIENT_SECRET),
    );
    expect(response.status).toBe(200);
    const body: { refresh_token: string } = await response.json();
    const refreshed = await h.postToken(
      path("symmetric"),
      { grant_type: "refresh_token", refresh_token: body.refresh_token },
      T0 + 10,
      basic("my-app", TEST_CLIENT_SECRET),
    );
    expect(refreshed.status).toBe(200);
  });

  it("accepts a form client_id equal to the Basic client id", async () => {
    const response = await h.postToken(
      path("symmetric"),
      exchange(await code("symmetric"), { client_id: "my-app" }),
      T0,
      basic("my-app", TEST_CLIENT_SECRET),
    );
    expect(response.status).toBe(200);
  });

  it("refuses a wrong secret with 401, a Basic challenge and no echo of the secret (RFC 6749 §5.2)", async () => {
    const response = await h.postToken(
      path("symmetric"),
      exchange(await code("symmetric")),
      T0,
      basic("my-app", "wrong-secret"),
    );
    expect(response.headers.get("www-authenticate")).toBe('Basic realm="token"');
    const body = await expectError(response, 401, "invalid_client", "client_secret");
    expect(JSON.stringify(body)).not.toContain("wrong-secret");
    expect(JSON.stringify(body)).not.toContain(TEST_CLIENT_SECRET);
  });

  it("refuses a Basic credential of another client id with 401", async () => {
    const response = await h.postToken(
      path("symmetric"),
      exchange(await code("symmetric")),
      T0,
      basic("other-app", TEST_CLIENT_SECRET),
    );
    await expectError(response, 401, "invalid_client", "names client other-app");
  });

  it("refuses a form client_id that differs from the Basic client id with 401", async () => {
    const response = await h.postToken(
      path("symmetric"),
      exchange(await code("symmetric"), { client_id: "other-app" }),
      T0,
      basic("my-app", TEST_CLIENT_SECRET),
    );
    await expectError(response, 401, "invalid_client", "does not match");
  });

  it("refuses a request with no credential with invalid_client", async () => {
    const response = await h.postToken(
      path("symmetric"),
      exchange(await code("symmetric"), { client_id: "my-app" }),
    );
    expect(response.headers.get("www-authenticate")).toBeNull();
    await expectError(response, 400, "invalid_client", "sends no credential");
  });

  it("refuses client_secret_post, which discovery does not list, with invalid_client", async () => {
    const response = await h.postToken(
      path("symmetric"),
      exchange(await code("symmetric"), { client_id: "my-app", client_secret: TEST_CLIENT_SECRET }),
    );
    await expectError(response, 400, "invalid_client", "client_secret_basic");
  });

  it("refuses a refresh without the credential with invalid_client", async () => {
    const first: { refresh_token: string } = await (
      await h.postToken(
        path("symmetric"),
        exchange(await code("symmetric")),
        T0,
        basic("my-app", TEST_CLIENT_SECRET),
      )
    ).json();
    const response = await h.postToken(
      path("symmetric"),
      { grant_type: "refresh_token", refresh_token: first.refresh_token, client_id: "my-app" },
      T0 + 10,
    );
    await expectError(response, 400, "invalid_client", "client_secret_basic");
  });
});

describe("a confidential-asymmetric client (SMART App Launch 2.2, client-confidential-asymmetric)", () => {
  it("exchanges a code with a client assertion checked against the registered JWKS URL", async () => {
    const response = await h.postToken(
      path("asymmetric"),
      exchange(await code("asymmetric"), assertionForm(await assertion("asymmetric"))),
    );
    expect(response.status).toBe(200);
    const body: { access_token: string } = await response.json();
    expect(body.access_token).toBeTypeOf("string");
  });

  it("exchanges a code with a client assertion checked against a registered JWK Set", async () => {
    const response = await h.postToken(
      path("inline"),
      exchange(await code("inline"), assertionForm(await assertion("inline"))),
    );
    expect(response.status).toBe(200);
  });

  it("refreshes with a fresh assertion and refuses a replayed one", async () => {
    const used = await assertion("asymmetric");
    const first: { refresh_token: string } = await (
      await h.postToken(path("asymmetric"), exchange(await code("asymmetric"), assertionForm(used)))
    ).json();
    const replayed = await h.postToken(
      path("asymmetric"),
      { grant_type: "refresh_token", refresh_token: first.refresh_token, ...assertionForm(used) },
      T0 + 10,
    );
    await expectError(replayed, 400, "invalid_client", "already used");
    const fresh = await h.postToken(
      path("asymmetric"),
      {
        grant_type: "refresh_token",
        refresh_token: first.refresh_token,
        ...assertionForm(await assertion("asymmetric")),
      },
      T0 + 10,
    );
    expect(fresh.status).toBe(200);
  });

  it("refuses an assertion whose aud is the token URL of another issuer", async () => {
    const response = await h.postToken(
      path("asymmetric"),
      exchange(
        await code("asymmetric"),
        assertionForm(await assertion("asymmetric", { aud: `${AUTH_ORIGIN}/auth/token` })),
      ),
    );
    await expectExact(
      response,
      400,
      "invalid_client",
      `client_assertion aud is ${AUTH_ORIGIN}/auth/token; it must be the issuer ${issuers.asymmetric.iss} (RFC 10070 section 4) or the token endpoint ${issuers.asymmetric.iss}/auth/token (SMART App Launch 2.2, client-confidential-asymmetric)`,
    );
  });

  it("refuses HTTP Basic from an asymmetric client with 401 and a Basic challenge", async () => {
    const response = await h.postToken(
      path("asymmetric"),
      exchange(await code("asymmetric")),
      T0,
      basic("my-app", TEST_CLIENT_SECRET),
    );
    expect(response.headers.get("www-authenticate")).toBe('Basic realm="token"');
    await expectError(response, 401, "invalid_client", "private_key_jwt");
  });

  it("refuses a request with no assertion with invalid_client", async () => {
    const response = await h.postToken(
      path("asymmetric"),
      exchange(await code("asymmetric"), { client_id: "my-app" }),
    );
    await expectError(response, 400, "invalid_client", "private_key_jwt");
  });

  it("refuses an assertion without client_assertion_type with 400 invalid_client (RFC 7521 §4.2.1)", async () => {
    const response = await h.postToken(
      path("asymmetric"),
      exchange(await code("asymmetric"), { client_assertion: await assertion("asymmetric") }),
    );
    await expectExact(
      response,
      400,
      "invalid_client",
      `client_assertion_type is required with client_assertion; send ${JWT_BEARER_ASSERTION} (RFC 7521 section 4.2, RFC 7523 section 2.2)`,
    );
  });

  it("refuses client_assertion_type without client_assertion with 400 invalid_client (RFC 7521 §4.2)", async () => {
    const response = await h.postToken(
      path("asymmetric"),
      exchange(await code("asymmetric"), { client_assertion_type: JWT_BEARER_ASSERTION }),
    );
    await expectExact(
      response,
      400,
      "invalid_client",
      "client_assertion_type is sent without client_assertion; send the signed JWT as client_assertion (RFC 7521 section 4.2)",
    );
  });

  it("refuses an assertion with client_secret with 400 invalid_client (RFC 7521 §4.2.1)", async () => {
    const response = await h.postToken(
      path("asymmetric"),
      exchange(await code("asymmetric"), {
        ...assertionForm(await assertion("asymmetric")),
        client_secret: "s",
      }),
    );
    await expectExact(
      response,
      400,
      "invalid_client",
      "the request authenticates the client with client_secret and client_assertion; use one method (RFC 6749 section 2.3, RFC 7521 section 4.2.1)",
    );
  });

  it("refuses an assertion with HTTP Basic with 401 invalid_client and a Basic challenge (RFC 7521 §4.2.1)", async () => {
    const response = await h.postToken(
      path("asymmetric"),
      exchange(await code("asymmetric"), assertionForm(await assertion("asymmetric"))),
      T0,
      basic("my-app", TEST_CLIENT_SECRET),
    );
    await expectExact(
      response,
      401,
      "invalid_client",
      "the request authenticates the client with the Authorization header and client_assertion; use one method (RFC 6749 section 2.3, RFC 7521 section 4.2.1)",
      'Basic realm="token"',
    );
  });
});

describe("the client assertion audience of a launch (decision T10; RFC 10070 §4; SMART App Launch 2.2)", () => {
  const iss = (kind: IssuerKind) => issuers[kind].iss;
  const token = (kind: IssuerKind) => `${iss(kind)}/auth/token`;

  it.each<[IssuerKind, string, (kind: IssuerKind) => string | string[], string]>([
    ["asymmetric", "the issuer by default", iss, "JWT"],
    [
      "asymmetric",
      "the issuer with typ client-authentication+jwt",
      iss,
      "client-authentication+jwt",
    ],
    ["rfc10070", "the issuer", iss, "client-authentication+jwt"],
    ["rfc10070", "the issuer in a one-element array with typ JWT", (k) => [iss(k)], "JWT"],
    ["smart-2.2", "the token URL", token, "JWT"],
  ])("%s exchanges a code with %s as aud", async (kind, _, aud, typ) => {
    const response = await h.postToken(
      path(kind),
      exchange(await code(kind), assertionForm(await assertion(kind, { aud: aud(kind) }, typ))),
    );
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
      "asymmetric",
      "an aud array of two values",
      (k) => [iss(k), token(k)],
      "JWT",
      () =>
        "client_assertion aud holds 2 values; it must hold exactly one (RFC 10070 section 4; SMART App Launch 2.2)",
    ],
    [
      "rfc10070",
      "the token URL",
      token,
      "JWT",
      (k) =>
        `client_assertion aud is the token endpoint ${token(k)}; this launch follows RFC 10070 section 4, which requires the issuer ${iss(k)} as the sole audience and forbids the token endpoint URL`,
    ],
    [
      "smart-2.2",
      "the issuer",
      iss,
      "JWT",
      (k) =>
        `client_assertion aud is the issuer ${iss(k)}; this launch follows SMART App Launch 2.2 (client-confidential-asymmetric), which requires the token endpoint ${token(k)}`,
    ],
    [
      "asymmetric",
      "typ client-authentication+jwt with the token URL",
      token,
      "client-authentication+jwt",
      (k) =>
        `client_assertion typ client-authentication+jwt declares RFC 10070, whose aud is the issuer ${iss(k)}, not the token endpoint ${token(k)} (RFC 10070 section 4)`,
    ],
  ])("%s refuses %s with 400 invalid_client", async (kind, _, aud, typ, description) => {
    const response = await h.postToken(
      path(kind),
      exchange(await code(kind), assertionForm(await assertion(kind, { aud: aud(kind) }, typ))),
    );
    await expectExact(response, 400, "invalid_client", description(kind));
  });
});

describe("what the token endpoint logs (reliability.md, Secrets and data)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs a wrong secret as one refusal, with no secret, code, verifier or token (ASVS 5.0 16.3.1)", async () => {
    const good = await code("symmetric");
    const wrong = await code("symmetric");
    const stderr = captureStderr();
    const issued = await h.postToken(
      path("symmetric"),
      exchange(good),
      T0,
      basic("my-app", TEST_CLIENT_SECRET),
    );
    expect(issued.status).toBe(200);
    const body: { access_token: string; refresh_token: string } = await issued.json();
    const refused = await h.postToken(
      path("symmetric"),
      exchange(wrong),
      T0,
      basic("my-app", "wrong-secret-Zp3"),
    );
    expect(refused.status).toBe(401);
    const text = stderr.text();
    for (const secret of [
      TEST_CLIENT_SECRET,
      "wrong-secret-Zp3",
      good,
      wrong,
      VERIFIER,
      body.access_token,
      body.refresh_token,
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(stderr.lines()).toEqual([
      {
        time: expect.any(Number),
        level: "info",
        msg: "the token endpoint refused the client",
        event: "token.client-auth-failed",
        requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        clientId: "my-app",
        method: "client_secret_basic",
        status: 401,
        reason: "invalid_client",
      },
    ]);
  });

  it("logs a replayed client assertion as one refusal, never the assertion", async () => {
    const used = await assertion("asymmetric");
    const stderr = captureStderr();
    const first = await h.postToken(
      path("asymmetric"),
      exchange(await code("asymmetric"), assertionForm(used)),
    );
    expect(first.status).toBe(200);
    const replayed = await h.postToken(
      path("asymmetric"),
      exchange(await code("asymmetric"), assertionForm(used)),
    );
    expect(replayed.status).toBe(400);
    expect(stderr.text()).not.toContain(used);
    expect(stderr.lines()).toMatchObject([
      {
        event: "token.client-auth-failed",
        method: "private_key_jwt",
        status: 400,
        reason: "invalid_client",
      },
    ]);
    expect(stderr.lines()).toHaveLength(1);
  });

  it("drops a client_id that does not parse, and logs no secret sent with it", async () => {
    const stderr = captureStderr();
    const response = await h.postToken(
      path("symmetric"),
      exchange(await code("symmetric"), {
        client_id: "bad\u00e9id",
        client_secret: "post-secret-W8k",
      }),
      T0,
    );
    expect(response.status).toBe(400);
    expect(stderr.text()).not.toContain("post-secret-W8k");
    const lines = stderr.lines();
    expect(lines).toMatchObject([
      { event: "token.client-auth-failed", method: "client_secret_post", reason: "invalid_client" },
    ]);
    expect(lines[0]).not.toHaveProperty("clientId");
  });
});
