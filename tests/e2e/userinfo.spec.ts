// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { decodeJwt } from "jose";
import { parseLaunchOptions } from "../../src/lib/launch/options";
import { fixedClock } from "../../src/server/clock";
import { importSealingKey } from "../../src/server/keys/sealing-key";
import { encodeOptionsCode } from "../../src/server/launch/codec";
import { directStandaloneInput, REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";

async function simCode(): Promise<string> {
  const sealing = {
    current: await importSealingKey(await readFile(".e2e-keys/seal-key", "utf8"), "e2e"),
  };
  const options = parseLaunchOptions(directStandaloneInput());
  if (!options.ok) throw new Error(options.error.description);
  const code = await encodeOptionsCode(
    sealing,
    options.value,
    fixedClock(Math.floor(Date.now() / 1000)),
  );
  if (!code.ok) throw new Error(code.error.description);
  return code.value;
}

test.describe("the UserInfo endpoint (OpenID Connect Core 1.0 §5.3)", () => {
  test("returns the profile of the signed-in user for the access token, and refuses no token", async ({
    request,
    baseURL,
  }) => {
    const issuer = `${baseURL}/sim/${await simCode()}`;
    const discovery = await (await request.get(`${issuer}/.well-known/smart-configuration`)).json();
    expect(discovery.userinfo_endpoint).toBe(`${issuer}/auth/userinfo`);
    expect(discovery.scopes_supported).toContain("profile");

    const query = new URLSearchParams({
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope: "launch/patient openid profile",
      state: "e2e-userinfo",
      aud: issuer,
      code_challenge: await s256(VERIFIER),
      code_challenge_method: "S256",
    });
    const authorize = await request.get(`${issuer}/auth/authorize?${query.toString()}`, {
      maxRedirects: 0,
    });
    const code = new URL(authorize.headers()["location"] ?? "").searchParams.get("code") ?? "";
    const tokens = await (
      await request.post(`${issuer}/auth/token`, {
        form: {
          grant_type: "authorization_code",
          code,
          redirect_uri: REDIRECT_URI,
          code_verifier: VERIFIER,
          client_id: "my-app",
        },
      })
    ).json();
    expect(tokens.scope).toBe("launch/patient openid profile");

    const userinfo = await request.get(discovery.userinfo_endpoint, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    expect(userinfo.status()).toBe(200);
    expect(userinfo.headers()["content-type"]).toBe("application/json");
    const body = await userinfo.json();
    expect(body).toEqual({
      sub: decodeJwt(tokens.id_token).sub,
      name: "Iris Voorbeeld",
      given_name: "Iris",
      family_name: "Voorbeeld",
    });

    const posted = await request.post(discovery.userinfo_endpoint, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    expect(posted.status()).toBe(200);

    const anonymous = await request.get(discovery.userinfo_endpoint);
    expect(anonymous.status()).toBe(401);
    expect(anonymous.headers()["www-authenticate"]).toMatch(/^Bearer realm="/);
  });
});
