// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type CryptoKey, exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  AUTH_ORIGIN,
  directEhrInput,
  directStandaloneInput,
  getRequest,
  locationQuery,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "../../../tests/fixtures/authorize";
import { backendLaunchInput, TEST_CLIENT_SECRET } from "../../../tests/fixtures/launch-options";
import { captureStderr } from "../../../tests/fixtures/log-capture";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import {
  BACKEND_SIMULATED_ERRORS,
  SIMULATED_ERRORS,
  type SimulatedError,
} from "../../lib/launch/options";
import { JWT_BEARER_ASSERTION } from "../token/client-assertion";

const SIMULATED = "simulated by the launch options";
const SCOPE = "launch/patient offline_access patient/composition-*.rs";
const JWKS_URL = "https://app.example.test/jwks.json";
const BACKEND_CLIENT = "bulk-exporter";

let h: TokenHarness;
let challenge: string;
let backendKey: CryptoKey;

beforeAll(async () => {
  h = await createTokenHarness();
  challenge = await s256(VERIFIER);
  const pair = await generateKeyPair("ES384", { extractable: true });
  backendKey = pair.privateKey;
  h.jwksByUrl.set(JWKS_URL, {
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: "ec-1", kty: "EC" }],
  });
});

type Choice = SimulatedError | undefined;

function withError(input: Record<string, unknown>, choice: Choice): Record<string, unknown> {
  return choice === undefined ? input : { ...input, simulatedError: choice };
}

function symmetric(choice: Choice): Record<string, unknown> {
  const input = directStandaloneInput();
  const client = input["client"] as Record<string, unknown>;
  return withError(
    {
      ...input,
      client: { ...client, auth: { type: "confidential-symmetric", secret: TEST_CLIENT_SECRET } },
    },
    choice,
  );
}

const sim = (code: string) => ({ kind: "sim", code }) as const;

function standaloneRequest(code: string): Request {
  const issuer = `${AUTH_ORIGIN}/sim/${code}`;
  return getRequest(`${issuer}/auth/authorize`, {
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: SCOPE,
    state: "st",
    aud: issuer,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
}

async function embeddedRequest(choice: Choice): Promise<Request> {
  const launch = await h.launchValue(withError(directEhrInput(), choice));
  return getRequest(`${AUTH_ORIGIN}/auth/authorize`, {
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: "launch openid patient/composition-*.r",
    state: "st",
    aud: AUTH_ORIGIN,
    launch,
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
}

async function authorizeStandalone(choice: Choice): Promise<Response> {
  const code = await h.simCode(withError(directStandaloneInput(), choice));
  return h.run(standaloneRequest(code), sim(code));
}

const AUTHORIZE_ERRORS = SIMULATED_ERRORS.filter((e) => e.startsWith("authorize-"));
const NOT_AUTHORIZE = [undefined, ...SIMULATED_ERRORS.filter((e) => !e.startsWith("authorize-"))];

async function expectPage(response: Response, about: string, error: SimulatedError) {
  // NOTE: RFC 6749 §4.1.2.1: an invalid client or redirection URI "MUST NOT" be redirected to.
  expect(response.status).toBe(400);
  expect(response.headers.get("location")).toBeNull();
  const text = await response.text();
  expect(text).toContain(about);
  expect(text).toContain(SIMULATED);
  expect(text).toContain(error);
}

describe("simulated errors at authorize (RFC 6749 §4.1.2.1)", () => {
  it.each([
    ["standalone", authorizeStandalone],
    ["embedded", async (choice: Choice) => h.run(await embeddedRequest(choice), { kind: "plain" })],
  ] as const)(
    "shows authorize-invalid-client on a launcher page, never a redirect (%s)",
    async (_kind, run) => {
      const response = await run("authorize-invalid-client");
      await expectPage(response, "client_id is not a client", "authorize-invalid-client");
    },
  );

  it("shows authorize-invalid-redirect-uri on a launcher page, never a redirect", async () => {
    const response = await authorizeStandalone("authorize-invalid-redirect-uri");
    await expectPage(response, "redirect_uri does not match", "authorize-invalid-redirect-uri");
  });

  it("shows authorize-invalid-redirect-uri for an embedded launch as well", async () => {
    const response = await h.run(await embeddedRequest("authorize-invalid-redirect-uri"), {
      kind: "plain",
    });
    await expectPage(response, "redirect_uri does not match", "authorize-invalid-redirect-uri");
  });

  it("redirects authorize-invalid-scope as invalid_scope with state", async () => {
    const response = await authorizeStandalone("authorize-invalid-scope");
    expect(response.status).toBe(302);
    const query = locationQuery(response);
    expect(query.get("error")).toBe("invalid_scope");
    expect(query.get("state")).toBe("st");
    expect(query.get("code")).toBeNull();
    expect(query.get("error_description")).toContain(SIMULATED);
  });

  it("redirects authorize-invalid-scope of an embedded launch as invalid_scope", async () => {
    const response = await h.run(await embeddedRequest("authorize-invalid-scope"), {
      kind: "plain",
    });
    expect(locationQuery(response).get("error")).toBe("invalid_scope");
  });

  it("lets a real refusal win over a simulated one", async () => {
    const code = await h.simCode(withError(directStandaloneInput(), "authorize-invalid-scope"));
    const request = new URL(standaloneRequest(code).url);
    request.searchParams.delete("state");
    const response = await h.run(new Request(request), sim(code));
    expect(locationQuery(response).get("error")).toBe("invalid_request");
    expect(locationQuery(response).get("error_description")).not.toContain(SIMULATED);
  });

  it.each(NOT_AUTHORIZE)("issues a code when the launch simulates %s", async (choice) => {
    for (const response of [
      await authorizeStandalone(choice),
      await h.run(await embeddedRequest(choice), { kind: "plain" }),
    ]) {
      expect(response.status).toBe(302);
      const query = locationQuery(response);
      expect(query.get("error")).toBeNull();
      expect(query.get("code")).not.toBeNull();
    }
  });

  it("covers every authorize choice in this suite", () => {
    expect(AUTHORIZE_ERRORS).toEqual([
      "authorize-invalid-client",
      "authorize-invalid-scope",
      "authorize-invalid-redirect-uri",
    ]);
  });
});

async function codeOf(input: Record<string, unknown>): Promise<{ sim: string; code: string }> {
  const code = await h.simCode(input);
  return { sim: code, code: await h.codeFor(standaloneRequest(code), sim(code)) };
}

const exchange = (simCode: string, code: string, extra: Record<string, string> = {}) =>
  h.postToken(
    sim(simCode),
    {
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: VERIFIER,
      client_id: "my-app",
      ...extra,
    },
    T0 + 5,
  );

const basic = {
  Authorization: `Basic ${Buffer.from(`my-app:${TEST_CLIENT_SECRET}`).toString("base64")}`,
};

async function expectTokenError(response: Response, status: number, error: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body: { error: string; error_description: string } = await response.json();
  expect(body.error).toBe(error);
  expect(body.error_description).toContain(SIMULATED);
  return body;
}

describe("token-invalid-client at the code exchange (RFC 6749 §5.2)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("answers a public client with 400 invalid_client", async () => {
    const { sim: s, code } = await codeOf(
      withError(directStandaloneInput(), "token-invalid-client"),
    );
    await expectTokenError(await exchange(s, code), 400, "invalid_client");
  });

  it("leaves the code unspent, as a real client authentication failure does", async () => {
    const { sim: s, code } = await codeOf(
      withError(directStandaloneInput(), "token-invalid-client"),
    );
    await exchange(s, code);
    const body = await expectTokenError(await exchange(s, code), 400, "invalid_client");
    expect(body.error_description).not.toContain("already used");
  });

  it("answers HTTP Basic with 401 and a Basic challenge", async () => {
    const { sim: s, code } = await codeOf(symmetric("token-invalid-client"));
    const response = await h.postToken(
      sim(s),
      {
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
      },
      T0 + 5,
      basic,
    );
    expect(response.headers.get("www-authenticate")).toBe('Basic realm="token"');
    await expectTokenError(response, 401, "invalid_client");
  });

  it("logs the simulated refusal as simulated, so it never reads as a real one", async () => {
    const { sim: s, code } = await codeOf(
      withError(directStandaloneInput(), "token-invalid-client"),
    );
    const stderr = captureStderr();
    await exchange(s, code);
    expect(stderr.lines()).toMatchObject([
      {
        event: "token.client-auth-failed",
        clientId: "my-app",
        method: "none",
        status: 400,
        reason: "simulated-invalid_client",
      },
    ]);
  });

  it("lets a real refusal win: a wrong code_verifier is still invalid_grant", async () => {
    const { sim: s, code } = await codeOf(
      withError(directStandaloneInput(), "token-invalid-client"),
    );
    const response = await exchange(s, code, {
      code_verifier: "wrong-verifier-wrong-verifier-wrong-verifier-0",
    });
    expect(response.status).toBe(400);
    const body: { error: string; error_description: string } = await response.json();
    expect(body.error).toBe("invalid_grant");
    expect(body.error_description).not.toContain(SIMULATED);
  });
});

async function refreshTokenOf(choice: Choice): Promise<{ sim: string; refresh: string }> {
  const { sim: s, code } = await codeOf(withError(directStandaloneInput(), choice));
  const response = await exchange(s, code);
  expect(response.status).toBe(200);
  const body: { refresh_token: string } = await response.json();
  return { sim: s, refresh: body.refresh_token };
}

const refreshWith = (simCode: string, token: string) =>
  h.postToken(sim(simCode), { grant_type: "refresh_token", refresh_token: token }, T0 + 10);

describe("token-expired-refresh-token (RFC 6749 §5.2, §6)", () => {
  it("issues the tokens at the code exchange, then refuses the refresh with invalid_grant", async () => {
    const { sim: s, refresh } = await refreshTokenOf("token-expired-refresh-token");
    const body = await expectTokenError(await refreshWith(s, refresh), 400, "invalid_grant");
    expect(body.error_description).toContain("refresh_token is expired");
  });

  it("keeps refusing it, never spending the token or revoking its family", async () => {
    const { sim: s, refresh } = await refreshTokenOf("token-expired-refresh-token");
    await refreshWith(s, refresh);
    const body = await expectTokenError(await refreshWith(s, refresh), 400, "invalid_grant");
    expect(body.error_description).not.toContain("revoked");
  });

  it.each([undefined, "request-invalid-token", "request-expired-token"] as const)(
    "exchanges and refreshes normally when the launch simulates %s",
    async (choice) => {
      const { sim: s, refresh } = await refreshTokenOf(choice);
      expect((await refreshWith(s, refresh)).status).toBe(200);
    },
  );
});

function assertion(simCode: string): Promise<string> {
  return new SignJWT({
    iss: BACKEND_CLIENT,
    sub: BACKEND_CLIENT,
    aud: `${AUTH_ORIGIN}/sim/${simCode}/auth/token`,
    exp: T0 + 120,
    jti: crypto.randomUUID(),
  })
    .setProtectedHeader({ alg: "ES384", kid: "ec-1", typ: "JWT" })
    .sign(backendKey);
}

async function clientCredentials(choice: Choice, signedAssertion?: string): Promise<Response> {
  const { simulatedError: _none, ...input } = backendLaunchInput();
  const code = await h.simCode(withError(input, choice));
  return h.postToken(sim(code), {
    grant_type: "client_credentials",
    scope: "system/composition-*.rs",
    client_assertion_type: JWT_BEARER_ASSERTION,
    client_assertion: signedAssertion ?? (await assertion(code)),
  });
}

describe("token-invalid-client for a backend service (SMART App Launch 2.2, Backend Services)", () => {
  it("answers a verified client assertion with 400 invalid_client", async () => {
    await expectTokenError(await clientCredentials("token-invalid-client"), 400, "invalid_client");
  });

  it("lets a real refusal win: an assertion for another audience is not the simulated error", async () => {
    const response = await clientCredentials("token-invalid-client", await assertion("other"));
    expect(response.status).toBe(400);
    const body: { error_description: string } = await response.json();
    expect(body.error_description).not.toContain(SIMULATED);
  });

  it.each([undefined, ...BACKEND_SIMULATED_ERRORS.filter((e) => e !== "token-invalid-client")])(
    "issues a token when the launch simulates %s",
    async (choice) => {
      expect((await clientCredentials(choice)).status).toBe(200);
    },
  );
});
