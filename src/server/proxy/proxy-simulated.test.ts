// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { type CryptoKey, decodeJwt, exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
import {
  backendLaunchInput,
  EHR_1,
  TEST_CLIENT_SECRET,
} from "../../../tests/fixtures/launch-options";
import { testOrigin } from "../../../tests/fixtures/origin";
import {
  createProxyHarness,
  PROXY_BASE,
  type ProxyHarness,
} from "../../../tests/fixtures/proxy-harness";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { REQUEST_SIMULATED_ERRORS, type SimulatedError } from "../../lib/launch/options";
import { fixedClock } from "../clock";
import type { IssuerPath } from "../discovery/handler";
import { signJwt } from "../jose/jwt";
import { generateSigningKey } from "../keys/signing-key";
import { JWT_BEARER_ASSERTION } from "../token/client-assertion";
import { serveProxy } from "./proxy";

const SIMULATED = "simulated by the launch options";
const JWKS_URL = "https://app.example.test/jwks.json";
const AT = T0 + 10;
const EHR = `/ehr/${EHR_1}`;

let h: TokenHarness;
let proxy: ProxyHarness;
let challenge: string;
let appKey: CryptoKey;

beforeAll(async () => {
  h = await createTokenHarness();
  proxy = await createProxyHarness();
  challenge = await s256(VERIFIER);
  const pair = await generateKeyPair("ES384", { extractable: true });
  appKey = pair.privateKey;
  h.jwksByUrl.set(JWKS_URL, {
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: "ec-1", kty: "EC" }],
  });
});

afterAll(() => proxy.close());

type Choice = SimulatedError | undefined;

/** A launch whose tokens the proxy sees: the issuer path and the token response body. */
interface Launched {
  readonly path: IssuerPath;
  readonly body: { access_token: string; expires_in: number; refresh_token?: string };
}

function withChoice(input: Record<string, unknown>, choice: Choice): Record<string, unknown> {
  const { simulatedError: _none, ...rest } = input;
  return choice === undefined ? rest : { ...rest, simulatedError: choice };
}

function withAuth(auth: Record<string, unknown>): Record<string, unknown> {
  const input = directStandaloneInput();
  const client = input["client"] as Record<string, unknown>;
  return { ...input, client: { ...client, auth } };
}

function assertion(audience: string, iss: string): Promise<string> {
  return new SignJWT({ iss, sub: iss, aud: audience, exp: T0 + 120, jti: crypto.randomUUID() })
    .setProtectedHeader({ alg: "ES384", kid: "ec-1", typ: "JWT" })
    .sign(appKey);
}

const basic = {
  Authorization: `Basic ${Buffer.from(`my-app:${TEST_CLIENT_SECRET}`).toString("base64")}`,
};

async function tokenBody(response: Response): Promise<Launched["body"]> {
  expect(response.status).toBe(200);
  return response.json();
}

type ClientKind = "public" | "confidential-symmetric" | "confidential-asymmetric";

const AUTHS: Readonly<Record<ClientKind, Record<string, unknown>>> = {
  public: { type: "public" },
  "confidential-symmetric": { type: "confidential-symmetric", secret: TEST_CLIENT_SECRET },
  "confidential-asymmetric": { type: "confidential-asymmetric", jwksUrl: JWKS_URL },
};

/** Runs a standalone launch of a registered client of `kind` to its token response. */
async function standalone(kind: ClientKind, choice: Choice): Promise<Launched> {
  const code = await h.simCode(withChoice(withAuth(AUTHS[kind]), choice));
  const iss = `${AUTH_ORIGIN}/sim/${code}`;
  const path = { kind: "sim", code } as const;
  const authorizationCode = await h.codeFor(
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
    path,
  );
  const form: Record<string, string> = {
    grant_type: "authorization_code",
    code: authorizationCode,
    redirect_uri: REDIRECT_URI,
    code_verifier: VERIFIER,
  };
  let headers: Record<string, string> = {};
  if (kind === "public") form["client_id"] = "my-app";
  if (kind === "confidential-symmetric") headers = basic;
  if (kind === "confidential-asymmetric") {
    form["client_assertion_type"] = JWT_BEARER_ASSERTION;
    form["client_assertion"] = await assertion(`${iss}/auth/token`, "my-app");
  }
  return { path, body: await tokenBody(await h.postToken(path, form, T0 + 5, headers)) };
}

/** Runs an embedded launch of the registered symmetric client under the plain issuer. */
async function embedded(choice: Choice): Promise<Launched> {
  const launch = await h.launchValue(withChoice(directEhrInput(), choice));
  const path = { kind: "plain" } as const;
  const code = await h.codeFor(
    getRequest(`${AUTH_ORIGIN}/auth/authorize`, {
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope: "launch patient/composition-*.r",
      state: "st",
      aud: AUTH_ORIGIN,
      launch,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }),
    path,
  );
  const form = {
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: VERIFIER,
  };
  return { path, body: await tokenBody(await h.postToken(path, form, T0 + 5, basic)) };
}

/** Runs a backend service launch of its confidential-asymmetric client. */
async function backend(choice: Choice): Promise<Launched> {
  const input = backendLaunchInput();
  const client = input["client"] as Record<string, unknown>;
  const code = await h.simCode(
    withChoice({ ...input, client: { ...client, auth: AUTHS["confidential-asymmetric"] } }, choice),
  );
  const path = { kind: "sim", code } as const;
  const response = await h.postToken(path, {
    grant_type: "client_credentials",
    scope: "system/composition-*.rs",
    client_assertion_type: JWT_BEARER_ASSERTION,
    client_assertion: await assertion(`${AUTH_ORIGIN}/sim/${code}/auth/token`, "bulk-exporter"),
  });
  return { path, body: await tokenBody(response) };
}

/** Calls the proxy of the launch's issuer with its access token. */
function callProxy(launched: Launched, method = "GET", target = EHR): Promise<Response> {
  const prefix = launched.path.kind === "sim" ? `/sim/${launched.path.code}` : "";
  return serveProxy(
    new Request(`${AUTH_ORIGIN}${prefix}/openehr/rest/v1${target}`, {
      method,
      headers: { Authorization: `Bearer ${launched.body.access_token}` },
    }),
    launched.path,
    proxy.context({
      origin: testOrigin(AUTH_ORIGIN),
      signing: h.signing,
      sealing: h.sealing,
      clock: fixedClock(AT),
    }),
  );
}

async function expectSimulated(response: Response, choice: SimulatedError, problem: string) {
  // NOTE: RFC 6750 §3: a 401 with a Bearer challenge carrying error="invalid_token".
  expect(response.status).toBe(401);
  const header = response.headers.get("www-authenticate") ?? "";
  expect(header.startsWith("Bearer realm=")).toBe(true);
  expect(header).toContain('error="invalid_token"');
  expect(header).toContain(
    `error_description="${problem}: ${SIMULATED} (simulatedError ${choice})"`,
  );
  const body: Record<string, string> = await response.json();
  expect(body["error"]).toBe("invalid_token");
  expect(body["error_description"]).toBe(`${problem}: ${SIMULATED} (simulatedError ${choice})`);
}

const PROBLEMS = {
  "request-invalid-token": "the access token is invalid",
  "request-expired-token": "the access token is expired",
} as const;

const LAUNCHES: ReadonlyArray<readonly [string, (choice: Choice) => Promise<Launched>]> = [
  ["a standalone launch of a public client", (c) => standalone("public", c)],
  ["a standalone launch of a symmetric client", (c) => standalone("confidential-symmetric", c)],
  ["a standalone launch of an asymmetric client", (c) => standalone("confidential-asymmetric", c)],
  ["an embedded launch of a symmetric client", embedded],
  ["a backend service", backend],
];

const CASES = LAUNCHES.flatMap(([name, run]) =>
  REQUEST_SIMULATED_ERRORS.map((choice) => [name, choice, run] as const),
);

describe("simulated invalid and expired tokens at the proxy (RFC 6750 §3.1, invalid_token)", () => {
  it.each(CASES)("refuses every call of %s that simulates %s with 401", async (_, choice, run) => {
    const launched = await run(choice);
    const before = proxy.stub.received.length;
    await expectSimulated(await callProxy(launched), choice, PROBLEMS[choice]);
    await expectSimulated(
      await callProxy(launched, "GET", `${EHR}/composition/x::y::1`),
      choice,
      PROBLEMS[choice],
    );
    await expectSimulated(
      await callProxy(launched, "GET", "/query/aql?q=x"),
      choice,
      PROBLEMS[choice],
    );
    // NOTE: no specification governs this: our own design (#24); a simulated refusal never
    // reaches the CDR, not even as a pre-flight read.
    expect(proxy.stub.received.length).toBe(before);
  });

  it.each(LAUNCHES)("forwards the call of %s that simulates no error", async (_, run) => {
    const launched = await run(undefined);
    const before = proxy.stub.received.length;
    expect((await callProxy(launched)).status).toBe(200);
    expect(proxy.stub.received.length).toBe(before + 1);
  });

  it.each([undefined, "token-expired-refresh-token"] as const)(
    "never leaks into a standalone launch that simulates %s",
    async (choice) => {
      const launched = await standalone("public", choice);
      expect(decodeJwt(launched.body.access_token)["sim_error"]).toBeUndefined();
      const response = await callProxy(launched);
      expect(response.status).toBe(200);
      expect(response.headers.get("www-authenticate")).toBeNull();
    },
  );

  it("signs the choice into the access token as sim_error, keeping a real exp and expires_in", async () => {
    const launched = await standalone("public", "request-expired-token");
    const claims = decodeJwt(launched.body.access_token);
    expect(claims["sim_error"]).toBe("request-expired-token");
    expect(launched.body.expires_in).toBe(3600);
    expect(claims.exp).toBe(T0 + 5 + 3600);
  });

  it("carries the choice into every refreshed access token", async () => {
    const launched = await standalone("public", "request-invalid-token");
    const refresh = launched.body.refresh_token;
    expect(refresh).toBeDefined();
    const response = await h.postToken(
      launched.path,
      { grant_type: "refresh_token", refresh_token: refresh ?? "" },
      T0 + 8,
    );
    const refreshed = { path: launched.path, body: await tokenBody(response) };
    await expectSimulated(
      await callProxy(refreshed),
      "request-invalid-token",
      PROBLEMS["request-invalid-token"],
    );
  });
});

describe("a real refusal wins over a simulated token error", () => {
  const sim = { sim_error: "request-expired-token" };

  async function expectReal(response: Response, about: string) {
    expect(response.status).toBe(401);
    const body: Record<string, string> = await response.json();
    expect(body["error"]).toBe("invalid_token");
    expect(body["error_description"]).toContain(about);
    expect(body["error_description"]).not.toContain(SIMULATED);
  }

  it("refuses a forged token as forged, never as simulated", async () => {
    const other = { current: await generateSigningKey() };
    const token = await proxy.token(sim, other);
    await expectReal(await proxy.call("GET", EHR, { token }), "the access token");
  });

  it("refuses a really expired token as expired, never as simulated (RFC 9068 §4)", async () => {
    const token = await signJwt(
      proxy.signing,
      {
        typ: "at+jwt",
        claims: {
          iss: "https://launch.example.test",
          sub: "practitioner-01",
          aud: PROXY_BASE,
          client_id: "my-app",
          scope: "user/composition-*.r",
          jti: "j",
          ...sim,
        },
        lifetimeSeconds: 60,
      },
      fixedClock(T0 - 3600),
    );
    await expectReal(await proxy.call("GET", EHR, { token }), "exp");
  });

  it("refuses a token whose aud names another resource as that", async () => {
    const token = await proxy.token({ ...sim, aud: "https://other.example.test/openehr/rest/v1" });
    await expectReal(await proxy.call("GET", EHR, { token }), "aud");
  });

  it("refuses an unknown sim_error as a malformed claim (RFC 9068 §4)", async () => {
    const token = await proxy.token({ sim_error: "request-forbidden" });
    await expectReal(await proxy.call("GET", EHR, { token }), "sim_error");
  });

  it("answers the simulated 401 before the scope check, never a 403", async () => {
    const token = await proxy.token({ ...sim, scope: "user/template-*.r" });
    const response = await proxy.call("GET", EHR, { token });
    expect(response.status).toBe(401);
    const body: Record<string, string> = await response.json();
    expect(body["error_description"]).toContain(SIMULATED);
  });
});
