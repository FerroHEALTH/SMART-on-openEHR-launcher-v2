// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { parseLaunchOptions } from "../../src/lib/launch/options";
import { fixedClock } from "../../src/server/clock";
import { encodeOptionsCode } from "../../src/server/launch/codec";
import { expect, test } from "../e2e-support/hydration";
import { e2eSealingKeys } from "../e2e-support/keys";
import { directStandaloneInput, REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";
import { backendLaunchInput, EHR_1 } from "../fixtures/launch-options";

async function simCode(input: Record<string, unknown> = directStandaloneInput()): Promise<string> {
  const sealing = await e2eSealingKeys();
  const options = parseLaunchOptions(input);
  if (!options.ok) throw new Error(options.error.description);
  const code = await encodeOptionsCode(
    sealing,
    options.value,
    fixedClock(Math.floor(Date.now() / 1000)),
  );
  if (!code.ok) throw new Error(code.error.description);
  return code.value;
}

test.describe("the token endpoint", () => {
  test("exchanges a code from authorize for tokens and the launch context, then refreshes", async ({
    request,
    baseURL,
  }) => {
    const issuer = `${baseURL}/sim/${await simCode()}`;
    const query = new URLSearchParams({
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope: "launch/patient openid offline_access patient/composition-*.rs",
      state: "e2e-state",
      aud: issuer,
      code_challenge: await s256(VERIFIER),
      code_challenge_method: "S256",
    });
    const authorize = await request.get(`${issuer}/auth/authorize?${query.toString()}`, {
      maxRedirects: 0,
    });
    const code = new URL(authorize.headers()["location"] ?? "").searchParams.get("code") ?? "";

    const response = await request.post(`${issuer}/auth/token`, {
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "my-app",
      },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(response.headers()["pragma"]).toBe("no-cache");
    const body = await response.json();
    expect(body).toMatchObject({ token_type: "Bearer", ehrId: EHR_1, need_patient_banner: true });
    expect(typeof body.id_token).toBe("string");

    const style = await request.get(body.smart_style_url);
    expect(style.status()).toBe(200);
    expect(await style.json()).toHaveProperty("color_background");

    const refreshed = await request.post(`${issuer}/auth/token`, {
      form: { grant_type: "refresh_token", refresh_token: body.refresh_token },
    });
    expect(refreshed.status()).toBe(200);

    const reused = await request.post(`${issuer}/auth/token`, {
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: VERIFIER,
        client_id: "my-app",
      },
    });
    expect(reused.status()).toBe(400);
    expect((await reused.json()).error).toBe("invalid_grant");
  });

  test("answers a GET with 405 and Allow: POST, OPTIONS (RFC 6749 §3.2, RFC 9110 §15.5.6)", async ({
    request,
  }) => {
    const response = await request.get("/auth/token");
    expect(response.status()).toBe(405);
    expect(response.headers()["allow"]).toBe("POST, OPTIONS");
  });

  test("issues a backend service a system/ access token with the client_credentials grant", async ({
    request,
    baseURL,
  }) => {
    const { privateKey, publicKey } = await generateKeyPair("ES384");
    const jwk = { ...(await exportJWK(publicKey)), kid: "e2e-backend" };
    const input = backendLaunchInput();
    const client = input["client"] as Record<string, unknown>;
    const issuer = `${baseURL}/sim/${await simCode({
      ...input,
      client: { ...client, auth: { type: "confidential-asymmetric", jwks: { keys: [jwk] } } },
    })}`;
    const discovery = await (await request.get(`${issuer}/.well-known/smart-configuration`)).json();
    expect(discovery.grant_types_supported).toContain("client_credentials");
    const now = Math.floor(Date.now() / 1000);
    const assertion = await new SignJWT({
      iss: "bulk-exporter",
      sub: "bulk-exporter",
      aud: discovery.token_endpoint,
      exp: now + 60,
      jti: crypto.randomUUID(),
    })
      .setProtectedHeader({ alg: "ES384", kid: "e2e-backend", typ: "JWT" })
      .sign(privateKey);
    const response = await request.post(discovery.token_endpoint, {
      form: {
        grant_type: "client_credentials",
        scope: "system/composition-*.rs",
        client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
        client_assertion: assertion,
      },
    });
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      token_type: "Bearer",
      expires_in: 300,
      scope: "system/composition-*.rs",
    });
    expect(body).not.toHaveProperty("refresh_token");
  });

  test("follows RFC 10070 §4 when the launch asks for it: the issuer as aud, never the token URL", async ({
    request,
    baseURL,
  }) => {
    const { privateKey, publicKey } = await generateKeyPair("ES384");
    const jwk = { ...(await exportJWK(publicKey)), kid: "e2e-rfc10070" };
    const input = backendLaunchInput();
    const client = input["client"] as Record<string, unknown>;
    const auth = { type: "confidential-asymmetric", jwks: { keys: [jwk] } };
    const issuer = `${baseURL}/sim/${await simCode({
      ...input,
      client: { ...client, auth: { ...auth, assertionAudience: "rfc10070" } },
    })}`;
    const tokenEndpoint = `${issuer}/auth/token`;
    const post = async (aud: string) => {
      const now = Math.floor(Date.now() / 1000);
      const assertion = await new SignJWT({
        iss: "bulk-exporter",
        sub: "bulk-exporter",
        aud,
        exp: now + 60,
        jti: crypto.randomUUID(),
      })
        .setProtectedHeader({ alg: "ES384", kid: "e2e-rfc10070", typ: "client-authentication+jwt" })
        .sign(privateKey);
      return request.post(tokenEndpoint, {
        form: {
          grant_type: "client_credentials",
          scope: "system/composition-*.rs",
          client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
          client_assertion: assertion,
        },
      });
    };
    expect((await post(issuer)).status()).toBe(200);
    const refused = await post(tokenEndpoint);
    expect(refused.status()).toBe(400);
    const body = await refused.json();
    expect(body.error).toBe("invalid_client");
    expect(body.error_description).toContain("forbids the token endpoint URL");
  });
});
