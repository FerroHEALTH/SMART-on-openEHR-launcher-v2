// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import type { IssuerPath } from "../../src/server/discovery/handler";
import { serveIntrospection } from "../../src/server/introspect/serve";
import { JWT_BEARER_ASSERTION } from "../../src/server/token/client-assertion";
import {
  AUTH_ORIGIN,
  directStandaloneInput,
  getRequest,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "./authorize";
import { BACKEND_CLIENT_ID, backendLaunchInput, TEST_CLIENT_SECRET } from "./launch-options";
import { createTokenHarness, type TokenHarness } from "./token-harness";

/** The client types an introspection test registers, each under its own `/sim/{code}` issuer. */
export type IssuerKind = "public" | "symmetric" | "asymmetric" | "backend";

/** One issuer of the harness: its path and its `iss`. */
export interface TestIssuer {
  readonly path: IssuerPath;
  readonly iss: string;
}

/** The token response members an introspection test reads. */
export interface Grant {
  readonly access_token: string;
  readonly refresh_token: string;
  readonly id_token?: string;
  readonly scope: string;
}

/** The token harness, one issuer per client type, and helpers to get tokens and introspect them. */
export interface IntrospectHarness {
  readonly h: TokenHarness;
  readonly issuers: Readonly<Record<IssuerKind, TestIssuer>>;
  /** Runs a launch and exchanges its code, returning the code and the token response. */
  grant(kind: IssuerKind, scope?: string): Promise<{ code: string; body: Grant }>;
  /** Posts a form to the introspection endpoint of an issuer at `at`. */
  post(
    issuer: TestIssuer,
    form: Readonly<Record<string, string>>,
    options?: { at?: number; headers?: Readonly<Record<string, string>>; method?: string },
  ): Promise<Response>;
  /** Signs a client assertion for the asymmetric issuer, or the backend one. */
  assertion(claims?: JWTPayload, kind?: "asymmetric" | "backend"): Promise<string>;
  /** Runs the client_credentials grant of the backend issuer and returns its token response. */
  backendGrant(): Promise<{ access_token: string; scope: string }>;
}

/** The scope the tests request: a patient launch with a refresh token and an `id_token`. */
export const TEST_SCOPE = "launch/patient openid offline_access patient/composition-*.rs";

/** An `Authorization` header with HTTP Basic credentials. */
export const basic = (id: string, secret: string) => ({
  Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
});

/** An `Authorization` header with a bearer token. */
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** The form members of a `private_key_jwt` client assertion. */
export const assertionForm = (value: string) => ({
  client_assertion_type: JWT_BEARER_ASSERTION,
  client_assertion: value,
});

function withAuth(auth: Record<string, unknown>): Record<string, unknown> {
  const input = directStandaloneInput();
  const client = input["client"] as Record<string, unknown>;
  return { ...input, client: { ...client, auth } };
}

const JWKS_URL = "https://app.example.test/jwks.json";

/** Creates the harness with throwaway keys and an issuer for each client type. */
export async function createIntrospectHarness(): Promise<IntrospectHarness> {
  const h = await createTokenHarness();
  const challenge = await s256(VERIFIER);
  const pair = await generateKeyPair("ES384", { extractable: true });
  h.jwksByUrl.set(JWKS_URL, {
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: "ec-1", kty: "EC" }],
  });
  const inputs: Record<IssuerKind, Record<string, unknown>> = {
    public: directStandaloneInput(),
    symmetric: withAuth({ type: "confidential-symmetric", secret: TEST_CLIENT_SECRET }),
    asymmetric: withAuth({ type: "confidential-asymmetric", jwksUrl: JWKS_URL }),
    backend: backendLaunchInput(),
  };
  const issuer = async (kind: IssuerKind): Promise<TestIssuer> => {
    const code = await h.simCode(inputs[kind]);
    return { path: { kind: "sim", code }, iss: `${AUTH_ORIGIN}/sim/${code}` };
  };
  const all: Record<IssuerKind, TestIssuer> = {
    public: await issuer("public"),
    symmetric: await issuer("symmetric"),
    asymmetric: await issuer("asymmetric"),
    backend: await issuer("backend"),
  };
  const assertion = (claims: JWTPayload = {}, kind: "asymmetric" | "backend" = "asymmetric") =>
    new SignJWT({
      iss: kind === "backend" ? BACKEND_CLIENT_ID : "my-app",
      sub: kind === "backend" ? BACKEND_CLIENT_ID : "my-app",
      aud: `${all[kind].iss}/auth/token`,
      exp: T0 + 120,
      jti: crypto.randomUUID(),
      ...claims,
    })
      .setProtectedHeader({ alg: "ES384", kid: "ec-1", typ: "JWT" })
      .sign(pair.privateKey);
  const credential = async (kind: IssuerKind): Promise<Record<string, string>> => {
    switch (kind) {
      case "public":
        return { client_id: "my-app" };
      case "symmetric":
        return {};
      case "asymmetric":
        return assertionForm(await assertion());
      case "backend":
        throw new Error("a backend service has no authorization code: use backendGrant");
    }
  };
  return {
    h,
    issuers: all,
    assertion,
    backendGrant: async () => {
      const response = await h.postToken(all.backend.path, {
        grant_type: "client_credentials",
        scope: "system/composition-*.rs",
        ...assertionForm(await assertion({}, "backend")),
      });
      if (response.status !== 200) throw new Error(`token: ${await response.text()}`);
      return response.json();
    },
    grant: async (kind, scope = TEST_SCOPE) => {
      const { path, iss } = all[kind];
      const code = await h.codeFor(
        getRequest(`${iss}/auth/authorize`, {
          response_type: "code",
          client_id: "my-app",
          redirect_uri: REDIRECT_URI,
          scope,
          state: "st-introspect",
          aud: iss,
          code_challenge: challenge,
          code_challenge_method: "S256",
        }),
        path,
      );
      const response = await h.postToken(
        path,
        {
          grant_type: "authorization_code",
          code,
          redirect_uri: REDIRECT_URI,
          code_verifier: VERIFIER,
          ...(await credential(kind)),
        },
        T0,
        kind === "symmetric" ? basic("my-app", TEST_CLIENT_SECRET) : {},
      );
      if (response.status !== 200) throw new Error(`token: ${await response.text()}`);
      return { code, body: await response.json() };
    },
    post: async (issuer, form, { at = T0, headers = {}, method = "POST" } = {}) => {
      const init: RequestInit =
        method === "POST"
          ? {
              method,
              headers: { "Content-Type": "application/x-www-form-urlencoded", ...headers },
              body: new URLSearchParams(form).toString(),
            }
          : { method, headers };
      return serveIntrospection(new Request(`${issuer.iss}/auth/introspect`, init), issuer.path, {
        ...h.tokenContext(at),
        features: new Set(["introspection"]),
      });
    },
  };
}
