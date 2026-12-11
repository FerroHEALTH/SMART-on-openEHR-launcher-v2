// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { parseLaunchOptions } from "../../src/lib/launch/options";
import { fixedClock } from "../../src/server/clock";
import { encodeOptionsCode } from "../../src/server/launch/codec";
import { expect, test } from "../e2e-support/hydration";
import { e2eSealingKeys } from "../e2e-support/keys";
import { directStandaloneInput, REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";

async function simCode(): Promise<string> {
  const sealing = await e2eSealingKeys();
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

test.describe("the introspection endpoint (RFC 7662; SMART App Launch 2.2, token-introspection)", () => {
  test("answers an active token with its grant and refuses a caller without authorization", async ({
    request,
    baseURL,
  }) => {
    const issuer = `${baseURL}/sim/${await simCode()}`;
    const discovery = await (await request.get(`${issuer}/.well-known/smart-configuration`)).json();
    expect(discovery.introspection_endpoint).toBe(`${issuer}/auth/introspect`);

    const query = new URLSearchParams({
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope: "launch/patient offline_access patient/composition-*.rs",
      state: "e2e-introspect",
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

    const active = await request.post(discovery.introspection_endpoint, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      form: { token: tokens.access_token },
    });
    expect(active.status()).toBe(200);
    expect(active.headers()["cache-control"]).toBe("no-store");
    expect(await active.json()).toMatchObject({
      active: true,
      scope: tokens.scope,
      client_id: "my-app",
      ehrId: tokens.ehrId,
    });

    const inactive = await request.post(discovery.introspection_endpoint, {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      form: { token: "not-a-token" },
    });
    expect(await inactive.json()).toEqual({ active: false });

    const anonymous = await request.post(discovery.introspection_endpoint, {
      form: { token: tokens.access_token },
    });
    expect(anonymous.status()).toBe(401);
    expect((await anonymous.json()).error).toBe("invalid_client");
  });
});
