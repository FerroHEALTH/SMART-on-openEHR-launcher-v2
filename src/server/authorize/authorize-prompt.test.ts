// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import { alterPart } from "../../../tests/fixtures/alter";
import {
  AUTH_ORIGIN,
  directStandaloneInput,
  getRequest,
  locationQuery,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "../../../tests/fixtures/authorize";
import {
  type AuthorizeHarness,
  createAuthorizeHarness,
} from "../../../tests/fixtures/authorize-harness";
import { EHR_1, EHR_2 } from "../../../tests/fixtures/launch-options";
import { fixedClock } from "../clock";
import { signJwt } from "../jose/jwt";
import { seal } from "../jose/seal";
import { generateSigningKey } from "../keys/signing-key";
import { decodeAuthorizationCode } from "./code";
import { SESSION_COOKIE, SESSION_LIFETIME_SECONDS } from "./session";

let h: AuthorizeHarness;
let challenge: string;

beforeAll(async () => {
  h = await createAuthorizeHarness();
  challenge = await s256(VERIFIER);
});

/** A launch that signs in only through a session, with one EHR so no picker is needed. */
const sessionInput = (extra: Record<string, unknown> = {}) => ({
  ...directStandaloneInput(),
  skipLogin: false,
  skipConsent: false,
  ...extra,
});

async function issuerFor(input: Record<string, unknown>) {
  const code = await h.simCode(input);
  return { code, iss: `${AUTH_ORIGIN}/sim/${code}` };
}

function params(iss: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: "launch/patient openid patient/composition-*.rs",
    state: "st-1",
    aud: iss,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...extra,
  };
}

async function sessionCookie(
  claims: Record<string, unknown> = {},
  lifetime = SESSION_LIFETIME_SECONDS,
): Promise<string> {
  const token = await seal(
    h.sealing,
    {
      typ: "session+jwe",
      claims: {
        user: "practitioner-01",
        userType: "practitioner",
        auth_time: T0 - 100,
        consents: [
          { client_id: "my-app", scope: "launch/patient openid patient/composition-*.rs" },
        ],
        ...claims,
      },
      lifetimeSeconds: lifetime,
    },
    fixedClock(T0 - 100),
  );
  return `theme=dark; ${SESSION_COOKIE}=${token}`;
}

async function send(
  input: Record<string, unknown>,
  extra: Record<string, string> = {},
  cookie?: string,
  at = T0,
) {
  const { code, iss } = await issuerFor(input);
  const request = getRequest(
    `${iss}/auth/authorize`,
    params(iss, extra),
    cookie === undefined ? {} : { Cookie: cookie },
  );
  return { response: await h.run(request, { kind: "sim", code }, at), iss };
}

const errorOf = (response: Response) => locationQuery(response).get("error");

describe("prompt=none (OpenID Connect Core 1.0 §3.1.2.1, §3.1.2.6; decision D3)", () => {
  it("answers login_required without a session", async () => {
    const { response } = await send(sessionInput(), { prompt: "none" });
    expect(errorOf(response)).toBe("login_required");
    expect(locationQuery(response).get("state")).toBe("st-1");
  });

  it("answers consent_required when sign-in is skipped but consent is not", async () => {
    const { response } = await send(sessionInput({ skipLogin: true }), { prompt: "none" });
    expect(errorOf(response)).toBe("consent_required");
  });

  // NOTE: OpenID Connect Core 1.0 §3.1.2.4, §3.1.2.6: remembering a consent is the OP's choice;
  // a skipped sign-in still reads the consents the session records for its user (D12, #252).
  it("issues a code with a skipped sign-in when the session records this user's consent", async () => {
    const input = sessionInput({ skipLogin: true });
    const { response } = await send(input, { prompt: "none" }, await sessionCookie());
    const code = locationQuery(response).get("code") ?? "";
    const grant = await decodeAuthorizationCode(h.sealing, code, fixedClock(T0));
    expect(grant).toMatchObject({ ok: true, value: { sub: "practitioner-01", auth_time: T0 } });
  });

  it("answers consent_required with a skipped sign-in when the session's consent is another user's", async () => {
    const cookie = await sessionCookie({ user: "practitioner-02" });
    const { response } = await send(sessionInput({ skipLogin: true }), { prompt: "none" }, cookie);
    expect(errorOf(response)).toBe("consent_required");
  });

  it("answers interaction_required when an EHR must be picked", async () => {
    const input = { ...directStandaloneInput(), ehrIds: [EHR_1, EHR_2] };
    const { response } = await send(input, { prompt: "none" });
    expect(errorOf(response)).toBe("interaction_required");
  });

  it("issues a code silently from a session that holds this client's consent", async () => {
    const { response } = await send(sessionInput(), { prompt: "none" }, await sessionCookie());
    const code = locationQuery(response).get("code") ?? "";
    const grant = await decodeAuthorizationCode(h.sealing, code, fixedClock(T0));
    expect(grant).toMatchObject({
      ok: true,
      value: { sub: "practitioner-01", auth_time: T0 - 100 },
    });
  });

  it("answers consent_required when the session's consent does not cover the grant", async () => {
    const cookie = await sessionCookie({ consents: [{ client_id: "my-app", scope: "openid" }] });
    const { response } = await send(sessionInput(), { prompt: "none" }, cookie);
    expect(errorOf(response)).toBe("consent_required");
  });

  it("answers consent_required when the consent was for another client", async () => {
    const cookie = await sessionCookie({
      consents: [
        { client_id: "other-app", scope: "launch/patient openid patient/composition-*.rs" },
      ],
    });
    const { response } = await send(sessionInput(), { prompt: "none" }, cookie);
    expect(errorOf(response)).toBe("consent_required");
  });

  it("is ignored without openid, so the request goes to the simulated steps", async () => {
    const { response, iss } = await send(sessionInput(), {
      prompt: "none",
      scope: "launch/patient patient/composition-*.rs",
    });
    expect(response.headers.get("location")?.startsWith(`${iss}/auth/steps?`)).toBe(true);
  });
});

describe("the session cookie (decision D3)", () => {
  it(`counts until its expiry, ${SESSION_LIFETIME_SECONDS} s after issue, then is refused`, async () => {
    const cookie = await sessionCookie();
    const end = T0 - 100 + SESSION_LIFETIME_SECONDS;
    const before = await send(sessionInput(), { prompt: "none" }, cookie, end - 1);
    expect(locationQuery(before.response).has("code")).toBe(true);
    const at = await send(sessionInput(), { prompt: "none" }, cookie, end);
    expect(errorOf(at.response)).toBe("login_required");
  });

  it.each([
    ["of another user type", { userType: "patient" }],
    ["of a practitioner the options do not offer", { user: "practitioner-02" }],
    ["with claims the launcher does not issue", { role: "admin" }],
  ])("is no session when it is %s", async (_, claims) => {
    const cookie = await sessionCookie(claims);
    const { response } = await send(sessionInput(), { prompt: "none" }, cookie);
    expect(errorOf(response)).toBe("login_required");
  });

  it("is no session when it is altered or sent twice", async () => {
    const cookie = await sessionCookie();
    const token = cookie.slice(cookie.lastIndexOf("=") + 1);
    const altered = cookie.replace(token, alterPart(token, 4));
    expect(errorOf((await send(sessionInput(), { prompt: "none" }, altered)).response)).toBe(
      "login_required",
    );
    const twice = `${cookie}; ${cookie.split("; ")[1]}`;
    expect(errorOf((await send(sessionInput(), { prompt: "none" }, twice)).response)).toBe(
      "login_required",
    );
  });

  it("asks for sign-in again past max_age, and not within it (OIDC Core 1.0 §3.1.2.1)", async () => {
    const cookie = await sessionCookie();
    const within = await send(sessionInput(), { prompt: "none", max_age: "100" }, cookie);
    expect(locationQuery(within.response).has("code")).toBe(true);
    const past = await send(sessionInput(), { prompt: "none", max_age: "99" }, cookie);
    expect(errorOf(past.response)).toBe("login_required");
  });

  it.each([
    ["prompt=login", { prompt: "login" }, ["sign-in"]],
    ["prompt=select_account", { prompt: "select_account" }, ["sign-in"]],
    ["max_age=0", { max_age: "0" }, ["sign-in"]],
    ["prompt=consent", { prompt: "consent" }, ["consent"]],
    ["an undefined prompt value, which is ignored", { prompt: "create" }, []],
  ])("handles %s with a session", async (_, extra, steps) => {
    const { code, iss } = await issuerFor(sessionInput());
    const request = getRequest(`${iss}/auth/authorize`, params(iss, extra), {
      Cookie: await sessionCookie(),
    });
    const outcome = await h.outcome(request, { kind: "sim", code });
    expect(outcome).toMatchObject(
      steps.length === 0 ? { kind: "code-redirect" } : { kind: "interaction", steps },
    );
  });
});

describe("id_token_hint with prompt=none (OIDC Core 1.0 §3.1.2.1)", () => {
  const direct = directStandaloneInput;

  async function hint(iss: string, claims: Record<string, unknown> = {}, signing = h.signing) {
    return signJwt(
      signing,
      {
        typ: "JWT",
        claims: { iss, sub: "practitioner-01", aud: "my-app", ...claims },
        lifetimeSeconds: 3600,
      },
      fixedClock(T0 - 7200),
    );
  }

  async function withHint(make: (iss: string) => Promise<string>, input = direct()) {
    const { code, iss } = await issuerFor(input);
    const request = getRequest(
      `${iss}/auth/authorize`,
      params(iss, { prompt: "none", id_token_hint: await make(iss) }),
    );
    return h.run(request, { kind: "sim", code });
  }

  it("accepts an expired hint that names the signed-in user", async () => {
    const response = await withHint((iss) => hint(iss));
    expect(locationQuery(response).has("code")).toBe(true);
  });

  it.each([
    ["another user", { sub: "practitioner-02" }],
    ["another client", { aud: "other-app" }],
    ["another issuer", { iss: AUTH_ORIGIN }],
  ])("answers login_required for a hint about %s", async (_, claims) => {
    expect(errorOf(await withHint((iss) => hint(iss, claims)))).toBe("login_required");
  });

  it("answers login_required for a hint signed by another key", async () => {
    const other = { current: await generateSigningKey() };
    expect(errorOf(await withHint((iss) => hint(iss, {}, other)))).toBe("login_required");
  });

  it("answers login_required for an access token passed as a hint (RFC 8725 §3.11)", async () => {
    const response = await withHint((iss) =>
      signJwt(
        h.signing,
        {
          typ: "at+jwt",
          claims: { iss, sub: "practitioner-01", aud: "my-app" },
          lifetimeSeconds: 60,
        },
        fixedClock(T0),
      ),
    );
    expect(errorOf(response)).toBe("login_required");
  });

  const patient = () => ({ ...direct(), userType: "patient", practitionerIds: [] });

  it("accepts a hint that names a signed-in patient by their fixture id (OIDC Core §2)", async () => {
    const response = await withHint((iss) => hint(iss, { sub: "patient-01" }), patient());
    expect(locationQuery(response).has("code")).toBe(true);
  });

  it("answers login_required for a hint that names a patient by their EHR id", async () => {
    const response = await withHint((iss) => hint(iss, { sub: EHR_1 }), patient());
    expect(errorOf(response)).toBe("login_required");
  });

  it("answers login_required for a hint that is not a JWT", async () => {
    expect(errorOf(await withHint(async () => "not-a-jwt"))).toBe("login_required");
  });
});
