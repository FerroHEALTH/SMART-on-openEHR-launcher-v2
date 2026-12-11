// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type CryptoKey, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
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
import { JWT_BEARER_ASSERTION } from "./client-assertion";

const JWKS_URL = "https://app.example.test/jwks.json";

let h: TokenHarness;
let challenge: string;
let privateKey: CryptoKey;
const issuers: Record<"symmetric" | "asymmetric" | "inline", { code: string; iss: string }> = {
  symmetric: { code: "", iss: "" },
  asymmetric: { code: "", iss: "" },
  inline: { code: "", iss: "" },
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
  };
  for (const kind of ["symmetric", "asymmetric", "inline"] as const) {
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

function assertion(kind: keyof typeof issuers, claims: JWTPayload = {}): Promise<string> {
  return new SignJWT({
    iss: "my-app",
    sub: "my-app",
    aud: `${issuers[kind].iss}/auth/token`,
    exp: T0 + 120,
    jti: crypto.randomUUID(),
    ...claims,
  })
    .setProtectedHeader({ alg: "ES384", kid: "ec-1", typ: "JWT" })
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
    await expectError(response, 400, "invalid_client", "aud must be the token endpoint");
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

  it("refuses an assertion without client_assertion_type with invalid_request", async () => {
    const response = await h.postToken(
      path("asymmetric"),
      exchange(await code("asymmetric"), { client_assertion: await assertion("asymmetric") }),
    );
    await expectError(response, 400, "invalid_request", "client_assertion_type is required");
  });
});
