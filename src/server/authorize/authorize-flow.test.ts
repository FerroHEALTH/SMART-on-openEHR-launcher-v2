// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import {
  AUTH_ORIGIN,
  directEhrInput,
  directStandaloneInput,
  getRequest,
  locationQuery,
  postRequest,
  REDIRECT_URI,
  s256,
  T0,
  VERIFIER,
} from "../../../tests/fixtures/authorize";
import {
  type AuthorizeHarness,
  createAuthorizeHarness,
} from "../../../tests/fixtures/authorize-harness";
import {
  EHR_1,
  EHR_2,
  EPISODE_1,
  TEST_CLIENT_SECRET,
} from "../../../tests/fixtures/launch-options";
import type { Result } from "../../lib/result";
import { fixedClock } from "../clock";
import { CODE_LIFETIME_SECONDS, type CodeGrant, decodeAuthorizationCode } from "./code";

let h: AuthorizeHarness;
let challenge: string;
let simCode: string;
let issuer: string;

beforeAll(async () => {
  h = await createAuthorizeHarness();
  challenge = await s256(VERIFIER);
  simCode = await h.simCode(directStandaloneInput());
  issuer = `${AUTH_ORIGIN}/sim/${simCode}`;
});

function params(extra: Record<string, string> = {}): Record<string, string> {
  return {
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: "launch/patient openid patient/composition-*.rs patient/Observation.rs",
    state: "st-1",
    aud: issuer,
    code_challenge: challenge,
    code_challenge_method: "S256",
    nonce: "n-0S6_WzA2Mj",
    ...extra,
  };
}

function value<T, E>(result: Result<T, E>): T {
  if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result.error)}`);
  return result.value;
}

async function codeOf(response: Response, at = T0): Promise<CodeGrant> {
  const code = locationQuery(response).get("code");
  if (code === null) throw new Error(`expected a code, got ${response.headers.get("location")}`);
  return value(await decodeAuthorizationCode(h.sealing, code, fixedClock(at)));
}

const sim = () => ({ kind: "sim", code: simCode }) as const;
const simUrl = () => `${issuer}/auth/authorize`;

describe("a standalone launch that needs no simulated step", () => {
  it("redirects with code and the unchanged state (SMART App Launch 2.2, Obtain authorization code)", async () => {
    const response = await h.run(getRequest(simUrl(), params()), sim());
    expect(response.status).toBe(302);
    expect(response.headers.get("location")?.startsWith(`${REDIRECT_URI}?code=`)).toBe(true);
    expect(locationQuery(response).get("state")).toBe("st-1");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("seals the client, redirect URI, challenge, grant, user, context and nonce in the code", async () => {
    const grant = await codeOf(await h.run(getRequest(simUrl(), params()), sim()));
    expect(grant).toMatchObject({
      iss: issuer,
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      code_challenge: challenge,
      scope: "launch/patient openid patient/composition-*.rs",
      sub: "practitioner-01",
      auth_time: T0,
      ehrId: EHR_1,
      nonce: "n-0S6_WzA2Mj",
    });
    expect(grant.episodeId).toBeUndefined();
    expect(grant.opt.launchType).toBe("standalone");
  });

  it("answers a POST with 303 and the same code shape (SMART App Launch 2.2: GET and POST)", async () => {
    const response = await h.run(postRequest(simUrl(), params()), sim());
    expect(response.status).toBe(303);
    expect((await codeOf(response)).client_id).toBe("my-app");
  });

  it("accepts aud as the org.openehr.rest base of the issuer (decision D9)", async () => {
    const response = await h.run(
      getRequest(simUrl(), params({ aud: `${issuer}/openehr/rest/v1` })),
      sim(),
    );
    expect(locationQuery(response).has("code")).toBe(true);
  });

  it("narrows the grant to the registration and leaves out scopes it does not offer", async () => {
    const response = await h.run(
      getRequest(simUrl(), params({ scope: "launch/patient patient/composition-*.crud fhirUser" })),
      sim(),
    );
    expect((await codeOf(response)).scope).toBe("launch/patient patient/composition-*.r");
  });

  it("refuses request with openid and ignores it and unknown parameters without (RFC 6749 §3.1)", async () => {
    const response = await h.run(
      getRequest(simUrl(), params({ display: "popup", foo: "bar", request: "x" })),
      sim(),
    );
    expect(locationQuery(response).get("error")).toBe("request_not_supported");
    const plain = await h.run(
      getRequest(simUrl(), params({ scope: "launch/patient", request: "x", foo: "bar" })),
      sim(),
    );
    expect(locationQuery(plain).has("code")).toBe(true);
  });

  it("keeps the query of the registered redirect URI (RFC 6749 §3.1.2)", async () => {
    const response = await h.run(
      getRequest(simUrl(), params({ redirect_uri: "https://app.example.test/cb?tenant=a" })),
      sim(),
    );
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("tenant")).toBe("a");
    expect(location.searchParams.has("code")).toBe(true);
  });
});

describe("the authorization code lifetime (decision D4: 60 s)", () => {
  it(`opens at ${CODE_LIFETIME_SECONDS - 1} s and is refused at ${CODE_LIFETIME_SECONDS} s`, async () => {
    const response = await h.run(getRequest(simUrl(), params()), sim());
    const code = locationQuery(response).get("code") ?? "";
    const before = await decodeAuthorizationCode(
      h.sealing,
      code,
      fixedClock(T0 + CODE_LIFETIME_SECONDS - 1),
    );
    expect(before.ok).toBe(true);
    const at = await decodeAuthorizationCode(
      h.sealing,
      code,
      fixedClock(T0 + CODE_LIFETIME_SECONDS),
    );
    expect(at).toMatchObject({ ok: false, error: { kind: "refused-artefact", reason: "expired" } });
  });

  it("gives each code its own jti, so the token endpoint can spend it once", async () => {
    const first = await codeOf(await h.run(getRequest(simUrl(), params()), sim()));
    const second = await codeOf(await h.run(getRequest(simUrl(), params()), sim()));
    expect(first.jti).not.toBe(second.jti);
  });
});

describe("an embedded launch", () => {
  const embedded = async (extra: Record<string, string> = {}) => {
    const launch = await h.launchValue(directEhrInput());
    return getRequest(
      `${AUTH_ORIGIN}/auth/authorize`,
      params({
        launch,
        aud: AUTH_ORIGIN,
        scope: "launch openid patient/composition-*.r",
        ...extra,
      }),
    );
  };

  it("takes the EHR and episode from the sealed launch value (SMART on openEHR, Embedded iFrame Launch)", async () => {
    const grant = await codeOf(await h.run(await embedded(), { kind: "plain" }));
    expect(grant).toMatchObject({
      ehrId: EHR_1,
      episodeId: EPISODE_1,
      iss: AUTH_ORIGIN,
      scope: "launch openid patient/composition-*.r",
    });
  });

  it("never puts the client secret in the redirect", async () => {
    const response = await h.run(await embedded(), { kind: "plain" });
    expect(response.headers.get("location")).not.toContain(TEST_CLIENT_SECRET);
  });

  it("lets a confidential client skip PKCE under optional-for-confidential (SMART on openEHR, Flow Recommendations)", async () => {
    const launch = await h.launchValue({ ...directEhrInput(), pkce: "optional-for-confidential" });
    const {
      code_challenge: _c,
      code_challenge_method: _m,
      ...rest
    } = params({
      launch,
      aud: AUTH_ORIGIN,
      scope: "launch",
    });
    const grant = await codeOf(
      await h.run(getRequest(`${AUTH_ORIGIN}/auth/authorize`, rest), { kind: "plain" }),
    );
    expect(grant.code_challenge).toBeUndefined();
  });

  it("refuses an EHR-launch issuer without the launch parameter", async () => {
    const code = await h.simCode(directEhrInput());
    const response = await h.run(
      getRequest(
        `${AUTH_ORIGIN}/sim/${code}/auth/authorize`,
        params({ aud: `${AUTH_ORIGIN}/sim/${code}`, scope: "openid" }),
      ),
      { kind: "sim", code },
    );
    expect(locationQuery(response).get("error")).toBe("invalid_request");
    expect(locationQuery(response).get("error_description")).toContain("launch is required");
  });
});

describe("the simulated steps (#21 builds the pages)", () => {
  const plainParams = (extra: Record<string, string> = {}) =>
    params({ aud: AUTH_ORIGIN, scope: "launch/patient patient/composition-*.rs", ...extra });

  it("sends the plain issuer's default launch to sign-in, consent and the EHR picker", async () => {
    const request = getRequest(`${AUTH_ORIGIN}/auth/authorize`, plainParams());
    const outcome = await h.outcome(request, { kind: "plain" });
    expect(outcome).toMatchObject({
      kind: "interaction",
      steps: ["sign-in", "consent", "ehr-picker"],
    });
    const response = await h.run(request, { kind: "plain" });
    const location = new URL(response.headers.get("location") ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(`${AUTH_ORIGIN}/auth/steps`);
    expect(location.searchParams.get("state")).toBe("st-1");
  });

  it("asks for an EHR when the options offer several (SMART on openEHR, Context Selection)", async () => {
    const code = await h.simCode({ ...directStandaloneInput(), ehrIds: [EHR_1, EHR_2] });
    const iss = `${AUTH_ORIGIN}/sim/${code}`;
    const outcome = await h.outcome(getRequest(`${iss}/auth/authorize`, params({ aud: iss })), {
      kind: "sim",
      code,
    });
    expect(outcome).toMatchObject({ kind: "interaction", steps: ["ehr-picker"] });
  });

  it("signs a patient in as their own EHR, with the fixture patient's id as sub (OIDC Core §2)", async () => {
    const code = await h.simCode({
      ...directStandaloneInput(),
      userType: "patient",
      practitionerIds: [],
    });
    const iss = `${AUTH_ORIGIN}/sim/${code}`;
    const response = await h.run(getRequest(`${iss}/auth/authorize`, params({ aud: iss })), {
      kind: "sim",
      code,
    });
    expect(await codeOf(response)).toMatchObject({ sub: "patient-01", ehrId: EHR_1 });
  });

  it("asks for an episode for launch/episode while episode context is offered, or takes the chosen one", async () => {
    const features = new Set(["episode-context"] as const);
    const request = getRequest(simUrl(), params({ scope: "launch/patient launch/episode" }));
    expect(await h.outcome(request, sim(), T0, features)).toMatchObject({
      kind: "interaction",
      steps: ["episode-picker"],
    });
    const code = await h.simCode({ ...directStandaloneInput(), episodeId: EPISODE_1 });
    const iss = `${AUTH_ORIGIN}/sim/${code}`;
    const chosen = await h.run(
      getRequest(
        `${iss}/auth/authorize`,
        params({ aud: iss, scope: "launch/patient launch/episode" }),
      ),
      { kind: "sim", code },
      T0,
      features,
    );
    expect((await codeOf(chosen)).episodeId).toBe(EPISODE_1);
  });

  it("withholds launch/episode and skips the episode picker when no EHR is in context", async () => {
    const features = new Set(["episode-context"] as const);
    const code = await h.simCode({ ...directStandaloneInput(), episodeId: EPISODE_1 });
    const iss = `${AUTH_ORIGIN}/sim/${code}`;
    const response = await h.run(
      getRequest(`${iss}/auth/authorize`, params({ aud: iss, scope: "openid launch/episode" })),
      { kind: "sim", code },
      T0,
      features,
    );
    const grant = await codeOf(response);
    expect(grant.scope).toBe("openid");
    expect(grant.ehrId).toBeUndefined();
    expect(grant.episodeId).toBeUndefined();
  });

  it("takes the episode of the launch value for launch/episode in an embedded launch", async () => {
    const features = new Set(["episode-context"] as const);
    const launch = await h.launchValue({
      ...directEhrInput(),
      client: { mode: "open" },
      pkce: "s256-required",
    });
    const response = await h.run(
      getRequest(
        `${AUTH_ORIGIN}/auth/authorize`,
        params({ launch, aud: AUTH_ORIGIN, scope: "launch launch/episode" }),
      ),
      { kind: "plain" },
      T0,
      features,
    );
    expect(await codeOf(response)).toMatchObject({
      episodeId: EPISODE_1,
      scope: "launch launch/episode",
    });
  });
});
