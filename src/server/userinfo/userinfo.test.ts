// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { decodeJwt } from "jose";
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
import { EHR_1, EHR_2 } from "../../../tests/fixtures/launch-options";
import { testOrigin } from "../../../tests/fixtures/origin";
import { testPeople } from "../../../tests/fixtures/people";
import { STUB_EHR } from "../../../tests/fixtures/stub-cdr";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { fixedClock } from "../clock";
import { unlistedPatientSub } from "../demo/people";
import type { Feature } from "../discovery/features";
import type { IssuerPath } from "../discovery/handler";
import { answerOptions } from "../http/method-policy";
import { signJwt } from "../jose/jwt";
import { generateSigningKey } from "../keys/signing-key";
import { USERINFO_CROSS_ORIGIN } from "./response";
import { serveUserInfo } from "./serve";

const REALM = `Bearer realm="${AUTH_ORIGIN}/auth/userinfo"`;
const FEATURES: ReadonlySet<Feature> = new Set(["userinfo"]);

let h: TokenHarness;
let challenge: string;
let SIM: IssuerPath;
let ISSUER: string;
let ENDPOINT: string;

beforeAll(async () => {
  h = await createTokenHarness();
  challenge = await s256(VERIFIER);
  const code = await h.simCode(directStandaloneInput());
  SIM = { kind: "sim", code };
  ISSUER = `${AUTH_ORIGIN}/sim/${code}`;
  ENDPOINT = `${ISSUER}/auth/userinfo`;
});

interface Tokens {
  readonly access_token: string;
  readonly id_token?: string;
  readonly scope: string;
}

async function tokens(scope: string, path: IssuerPath = SIM): Promise<Tokens> {
  const issuer = path.kind === "sim" ? `${AUTH_ORIGIN}/sim/${path.code}` : AUTH_ORIGIN;
  const code = await h.codeFor(
    getRequest(`${issuer}/auth/authorize`, {
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope,
      state: "st-userinfo",
      aud: issuer,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }),
    path,
    T0,
    FEATURES,
  );
  const response = await h.postToken(path, {
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: VERIFIER,
    client_id: "my-app",
  });
  if (response.status !== 200) throw new Error(`token: ${await response.text()}`);
  return response.json();
}

function ask(
  init: { method?: string; headers?: Record<string, string>; body?: string; url?: string } = {},
  at = T0,
  path: IssuerPath = SIM,
): Promise<Response> {
  const issuer = path.kind === "sim" ? `${AUTH_ORIGIN}/sim/${path.code}` : AUTH_ORIGIN;
  const { url = `${issuer}/auth/userinfo`, ...rest } = init;
  return serveUserInfo(new Request(url, rest), path, {
    origin: testOrigin(AUTH_ORIGIN),
    sealing: h.sealing,
    signing: h.signing,
    clock: fixedClock(at),
    features: FEATURES,
    people: testPeople,
  });
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function expectChallenge(
  response: Response,
  status: number,
  error: string,
  says: string,
): Promise<void> {
  expect(response.status).toBe(status);
  const header = response.headers.get("www-authenticate") ?? "";
  expect(header.startsWith(`${REALM}, error="${error}", error_description="`)).toBe(true);
  const body: { error: string; error_description: string } = await response.json();
  expect(body.error).toBe(error);
  expect(body.error_description).toContain(says);
}

describe("a UserInfo request with a valid token (OpenID Connect Core 1.0 §5.3)", () => {
  it("answers GET with sub and the profile claims, as application/json any origin may read", async () => {
    const { access_token, id_token } = await tokens("launch/patient openid profile");
    const response = await ask({ headers: bearer(access_token) });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    const body = await response.json();
    expect(body).toEqual({
      sub: "practitioner-01",
      name: "Maren Okafor",
      given_name: "Maren",
      family_name: "Okafor",
    });
    // NOTE: OpenID Connect Core 1.0 §5.3.2: sub "MUST be verified to exactly match" the id_token's.
    expect(body.sub).toBe(decodeJwt(id_token ?? "").sub);
  });

  it("answers POST the same way (§5.3: GET and POST)", async () => {
    const { access_token } = await tokens("openid profile");
    const response = await ask({ method: "POST", headers: bearer(access_token) });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      sub: "practitioner-01",
      family_name: "Okafor",
    });
  });

  it("accepts the scheme in any case (RFC 9110 §11.1)", async () => {
    const { access_token } = await tokens("openid");
    const response = await ask({ headers: { authorization: `bearer ${access_token}` } });
    expect(response.status).toBe(200);
  });

  it("returns sub only for a token granted openid without profile (§5.4)", async () => {
    const { access_token } = await tokens("openid");
    expect(await (await ask({ headers: bearer(access_token) })).json()).toEqual({
      sub: "practitioner-01",
    });
  });

  it("omits the profile claims of a user the directory does not know (§5.3.2)", async () => {
    const token = await signJwt(
      h.signing,
      {
        typ: "at+jwt",
        claims: {
          iss: ISSUER,
          sub: "practitioner-99",
          aud: [`${ISSUER}/openehr/rest/v1`, ENDPOINT],
          client_id: "my-app",
          scope: "openid profile",
          jti: "j-1",
        },
        lifetimeSeconds: 60,
      },
      fixedClock(T0),
    );
    expect(await (await ask({ headers: bearer(token) })).json()).toEqual({
      sub: "practitioner-99",
    });
  });

  it("accepts a token just before its exp (RFC 7519 §4.1.4)", async () => {
    const { access_token } = await tokens("openid");
    expect((await ask({ headers: bearer(access_token) }, T0 + 3599)).status).toBe(200);
  });
});

describe("a patient sign-in (OpenID Connect Core 1.0 §2, §5.3.2, §5.7)", () => {
  async function patientPath(ehrId: string): Promise<IssuerPath> {
    const code = await h.simCode({
      ...directStandaloneInput(),
      userType: "patient",
      practitionerIds: [],
      ehrIds: [ehrId],
    });
    return { kind: "sim", code };
  }

  it("gives the id_token, the access token and UserInfo the fixture patient's id as sub", async () => {
    const path = await patientPath(EHR_1);
    const { access_token, id_token } = await tokens("launch/patient openid profile", path);
    expect(decodeJwt(id_token ?? "").sub).toBe("patient-01");
    expect(decodeJwt(access_token).sub).toBe("patient-01");
    const response = await ask({ headers: bearer(access_token) }, T0, path);
    expect(await response.json()).toEqual({
      sub: "patient-01",
      name: "Lotte Brandsma",
      given_name: "Lotte",
      family_name: "Brandsma",
    });
  });

  it("names a deceased patient in UserInfo as any other", async () => {
    const path = await patientPath(STUB_EHR.deceasedInfant);
    const { access_token } = await tokens("launch/patient openid profile", path);
    const response = await ask({ headers: bearer(access_token) }, T0, path);
    expect(await response.json()).toEqual({
      sub: "patient-12",
      name: "Sanne Kuipers",
      given_name: "Sanne",
      family_name: "Kuipers",
    });
  });

  it("gives a patient whose EHR the fixture does not list a derived sub, never the ehrId", async () => {
    const path = await patientPath(EHR_2);
    const { access_token, id_token } = await tokens("launch/patient openid profile", path);
    const sub = unlistedPatientSub(EHR_2);
    expect(sub).not.toContain(EHR_2);
    expect(decodeJwt(id_token ?? "").sub).toBe(sub);
    expect(decodeJwt(access_token).sub).toBe(sub);
    const response = await ask({ headers: bearer(access_token) }, T0, path);
    expect(await response.json()).toEqual({ sub });
  });
});

describe("refusals without a usable credential (RFC 6750 §3.1)", () => {
  it("answers 401 with a bare Bearer challenge when no token is sent", async () => {
    const response = await ask();
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(REALM);
    expect(await response.json()).toEqual({});
  });

  it("answers 401 with a bare challenge to another scheme", async () => {
    const response = await ask({ headers: { authorization: "Basic bXktYXBwOnNlY3JldA==" } });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(REALM);
  });

  it("refuses a malformed Bearer header with 400 invalid_request (§2.1)", async () => {
    for (const authorization of ["Bearer", "Bearer a b", 'Bearer a"b', "Bearer  "]) {
      await expectChallenge(
        await ask({ headers: { authorization } }),
        400,
        "invalid_request",
        "Authorization header",
      );
    }
  });

  it("refuses access_token in the query with 400 invalid_request (§2.3)", async () => {
    const { access_token } = await tokens("openid");
    await expectChallenge(
      await ask({ url: `${ENDPOINT}?access_token=${access_token}` }),
      400,
      "invalid_request",
      "access_token parameter is not accepted",
    );
  });

  it("refuses access_token in a form body with 400 invalid_request (§2.2)", async () => {
    const { access_token } = await tokens("openid");
    await expectChallenge(
      await ask({
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `access_token=${access_token}`,
      }),
      400,
      "invalid_request",
      "access_token parameter is not accepted",
    );
  });

  it("refuses a token sent two ways with 400 invalid_request (§3.1)", async () => {
    const { access_token } = await tokens("openid");
    await expectChallenge(
      await ask({ url: `${ENDPOINT}?access_token=x`, headers: bearer(access_token) }),
      400,
      "invalid_request",
      "more than one way",
    );
  });

  it("refuses an oversized form body with 400 invalid_request", async () => {
    await expectChallenge(
      await ask({
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `x=${"a".repeat(16_384)}`,
      }),
      400,
      "invalid_request",
      "over the limit",
    );
  });
});

describe("refusals of the token itself: 401 invalid_token (RFC 6750 §3.1; RFC 9068 §4)", () => {
  it("refuses an expired token", async () => {
    const { access_token } = await tokens("openid");
    await expectChallenge(
      await ask({ headers: bearer(access_token) }, T0 + 3600),
      401,
      "invalid_token",
      "expired",
    );
  });

  it("refuses a token with an altered signature", async () => {
    const { access_token } = await tokens("openid");
    // The tenth character of the signature carries six full bits, so a change always alters it.
    const at = access_token.lastIndexOf(".") + 10;
    const flipped = access_token[at] === "A" ? "B" : "A";
    const altered = `${access_token.slice(0, at)}${flipped}${access_token.slice(at + 1)}`;
    await expectChallenge(
      await ask({ headers: bearer(altered) }),
      401,
      "invalid_token",
      "does not verify",
    );
  });

  it("refuses an id_token presented as an access token (RFC 8725 §3.11)", async () => {
    const { id_token } = await tokens("openid");
    await expectChallenge(
      await ask({ headers: bearer(id_token ?? "") }),
      401,
      "invalid_token",
      "wrong typ",
    );
  });

  it("refuses a token signed by a key the launcher does not hold", async () => {
    const other = { current: await generateSigningKey() };
    const token = await signJwt(
      other,
      {
        typ: "at+jwt",
        claims: { iss: ISSUER, sub: "x", aud: ENDPOINT, scope: "openid" },
        lifetimeSeconds: 60,
      },
      fixedClock(T0),
    );
    await expectChallenge(await ask({ headers: bearer(token) }), 401, "invalid_token", "kid");
  });

  it("refuses a token of another issuer", async () => {
    const { access_token } = await tokens("openid");
    await expectChallenge(
      await ask({ headers: bearer(access_token) }, T0, { kind: "plain" }),
      401,
      "invalid_token",
      "iss",
    );
  });

  it("refuses a token whose aud does not name the UserInfo endpoint (RFC 9068 §4)", async () => {
    const token = await signJwt(
      h.signing,
      {
        typ: "at+jwt",
        claims: {
          iss: ISSUER,
          sub: "practitioner-01",
          aud: `${ISSUER}/openehr/rest/v1`,
          scope: "openid",
        },
        lifetimeSeconds: 60,
      },
      fixedClock(T0),
    );
    await expectChallenge(await ask({ headers: bearer(token) }), 401, "invalid_token", "aud");
  });

  it("refuses a token without sub", async () => {
    const token = await signJwt(
      h.signing,
      {
        typ: "at+jwt",
        claims: { iss: ISSUER, aud: ENDPOINT, scope: "openid" },
        lifetimeSeconds: 60,
      },
      fixedClock(T0),
    );
    await expectChallenge(await ask({ headers: bearer(token) }), 401, "invalid_token", "sub");
  });

  it("refuses a token whose scope claim does not parse", async () => {
    const token = await signJwt(
      h.signing,
      {
        typ: "at+jwt",
        claims: { iss: ISSUER, sub: "practitioner-01", aud: ENDPOINT, scope: "openid  profile" },
        lifetimeSeconds: 60,
      },
      fixedClock(T0),
    );
    await expectChallenge(await ask({ headers: bearer(token) }), 401, "invalid_token", "scope");
  });
});

describe("a token without openid: 403 insufficient_scope (RFC 6750 §3.1)", () => {
  it("names openid in the scope attribute and the held scopes in the description", async () => {
    const { access_token } = await tokens("launch/patient patient/composition-*.rs");
    const response = await ask({ headers: bearer(access_token) });
    expect(response.status).toBe(403);
    expect(response.headers.get("www-authenticate")).toBe(
      `${REALM}, error="insufficient_scope", error_description="the access token was not granted openid; it holds: patient/composition-*.rs", scope="openid"`,
    );
    expect(await response.json()).toMatchObject({ error: "insufficient_scope", scope: "openid" });
  });

  it("refuses a token with no scope claim at all", async () => {
    const { access_token } = await tokens("launch/patient");
    const response = await ask({ headers: bearer(access_token) });
    expect(response.status).toBe(403);
    expect((await response.json()).error_description).toContain("no scope");
  });
});

describe("the edges of the endpoint", () => {
  it("answers a CORS preflight that lets a browser app send its bearer token (OIDC Core §5.3)", () => {
    const response = answerOptions({
      declared: ["GET", "POST"],
      crossOrigin: USERINFO_CROSS_ORIGIN,
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe("GET, HEAD, POST, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "Authorization, Content-Type",
    );
  });

  it("answers another method with 405 and Allow", async () => {
    const response = await ask({ method: "PUT" });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD, POST, OPTIONS");
  });

  it("answers 404 under a /sim/{code} the launcher did not seal", async () => {
    const forged = "eyJhbGciOiJkaXIifQ..aXY.Y2lwaGVy.dGFn";
    const response = await ask({}, T0, { kind: "sim", code: forged });
    expect(response.status).toBe(404);
  });
});
