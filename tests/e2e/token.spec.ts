// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { parseLaunchOptions } from "../../src/lib/launch/options";
import { fixedClock } from "../../src/server/clock";
import { importSealingKey } from "../../src/server/keys/sealing-key";
import { encodeOptionsCode } from "../../src/server/launch/codec";
import { directStandaloneInput, REDIRECT_URI, s256, VERIFIER } from "../fixtures/authorize";
import { EHR_1 } from "../fixtures/launch-options";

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
});
