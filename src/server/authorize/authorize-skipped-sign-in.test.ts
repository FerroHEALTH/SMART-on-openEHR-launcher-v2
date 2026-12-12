// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { decodeJwt } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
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
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { fixedClock } from "../clock";
import { decodeAuthorizationCode } from "./code";

// A skipped sign-in signs the one user in once, when the launch options are sealed (decision
// D12; no specification governs a simulated sign-in: our own design). `simCode` seals at T0.

let h: TokenHarness;
let challenge: string;
let simCode: string;

beforeAll(async () => {
  h = await createTokenHarness();
  challenge = await s256(VERIFIER);
  simCode = await h.simCode(directStandaloneInput());
});

const sim = (code = simCode) => ({ kind: "sim", code }) as const;
const issuerOf = (code: string) => `${AUTH_ORIGIN}/sim/${code}`;

function params(iss: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: "launch/patient openid offline_access patient/composition-*.rs",
    state: "st-1",
    aud: iss,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...extra,
  };
}

async function authorizeAt(at: number, extra: Record<string, string> = {}, code = simCode) {
  const iss = issuerOf(code);
  return h.run(getRequest(`${iss}/auth/authorize`, params(iss, extra)), sim(code), at);
}

async function authTimeOf(response: Response, at: number): Promise<number> {
  const code = locationQuery(response).get("code");
  if (code === null) throw new Error(`expected a code, got ${response.headers.get("location")}`);
  const grant = await decodeAuthorizationCode(h.sealing, code, fixedClock(at));
  if (!grant.ok) throw new Error("the code does not open");
  return grant.value.auth_time;
}

/** Checks a refusal at the redirect URI: 302, the error, the state and a description. */
function expectRefusal(response: Response, error: string, description: RegExp) {
  expect(response.status).toBe(302);
  expect(response.headers.get("location")?.startsWith(`${REDIRECT_URI}?`)).toBe(true);
  const query = locationQuery(response);
  expect(query.get("error")).toBe(error);
  expect(query.get("state")).toBe("st-1");
  expect(query.has("code")).toBe(false);
  expect(query.get("error_description")).toMatch(description);
}

describe("the auth_time of a skipped sign-in (OIDC Core 1.0 §2)", () => {
  it("is the instant the launch options code was sealed, the same across two authorize requests", async () => {
    expect(await authTimeOf(await authorizeAt(T0 + 10), T0 + 10)).toBe(T0);
    expect(await authTimeOf(await authorizeAt(T0 + 500), T0 + 500)).toBe(T0);
  });

  it("is the same for a prompt=none request as for the first one", async () => {
    const first = await authTimeOf(await authorizeAt(T0 + 5), T0 + 5);
    const silent = await authTimeOf(await authorizeAt(T0 + 6, { prompt: "none" }), T0 + 6);
    expect(silent).toBe(first);
  });

  it("is the launch value's instant for an EHR launch", async () => {
    const launch = await h.launchValue(directEhrInput(), T0 - 30);
    const response = await h.run(
      getRequest(`${AUTH_ORIGIN}/auth/authorize`, {
        ...params(AUTH_ORIGIN),
        scope: "launch openid patient/composition-*.rs",
        launch,
      }),
      { kind: "plain" },
      T0,
    );
    expect(await authTimeOf(response, T0)).toBe(T0 - 30);
  });

  it("is the auth_time of the id_token, the access token and a refreshed access token", async () => {
    const at = T0 + 200;
    const code = locationQuery(await authorizeAt(at)).get("code") ?? "";
    const exchange = {
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: VERIFIER,
      client_id: "my-app",
    };
    const body: { id_token: string; access_token: string; refresh_token: string } = await (
      await h.postToken(sim(), exchange, at)
    ).json();
    expect(decodeJwt(body.id_token)).toMatchObject({ auth_time: T0 });
    expect(decodeJwt(body.access_token)).toMatchObject({ auth_time: T0 });
    const refreshed: { access_token: string } = await (
      await h.postToken(
        sim(),
        { grant_type: "refresh_token", refresh_token: body.refresh_token, client_id: "my-app" },
        at + 900,
      )
    ).json();
    expect(decodeJwt(refreshed.access_token)).toMatchObject({ auth_time: T0 });
  });
});

describe("prompt with a skipped sign-in (OIDC Core 1.0 §3.1.2.1, §3.1.2.6)", () => {
  it("issues a code for prompt=none when consent is skipped too", async () => {
    const response = await authorizeAt(T0 + 60, { prompt: "none" });
    expect(locationQuery(response).has("code")).toBe(true);
  });

  it("answers consent_required for prompt=none when consent is not skipped", async () => {
    const code = await h.simCode({ ...directStandaloneInput(), skipConsent: false });
    expectRefusal(await authorizeAt(T0, { prompt: "none" }, code), "consent_required", /consent/);
  });

  it.each([
    ["prompt=login", { prompt: "login" }, /prompt asks for a new sign-in/],
    ["prompt=select_account", { prompt: "select_account" }, /prompt asks for a new sign-in/],
    ["prompt=login consent", { prompt: "login consent" }, /prompt asks for a new sign-in/],
    ["max_age=0", { max_age: "0" }, /max_age=0 asks for a new sign-in/],
  ])("answers login_required for %s, since no sign-in page can be shown", async (_, extra, why) => {
    expectRefusal(await authorizeAt(T0 + 1, extra), "login_required", why);
  });
});

describe("max_age with a skipped sign-in (OIDC Core 1.0 §3.1.2.1)", () => {
  it.each([
    ["just before", 99],
    ["at", 100],
  ])("issues a code %s max_age seconds after the launch options were sealed", async (_, age) => {
    const response = await authorizeAt(T0 + age, { max_age: "100" });
    expect(await authTimeOf(response, T0 + age)).toBe(T0);
  });

  it("answers login_required just after max_age has passed", async () => {
    expectRefusal(
      await authorizeAt(T0 + 101, { max_age: "100" }),
      "login_required",
      /max_age=100, but the skipped sign-in happened 101 seconds ago/,
    );
  });

  it("answers login_required past max_age with prompt=none too", async () => {
    const within = await authorizeAt(T0 + 100, { max_age: "100", prompt: "none" });
    expect(locationQuery(within).has("code")).toBe(true);
    expectRefusal(
      await authorizeAt(T0 + 101, { max_age: "100", prompt: "none" }),
      "login_required",
      /max_age=100/,
    );
  });
});
