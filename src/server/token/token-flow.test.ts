// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { decodeJwt, decodeProtectedHeader } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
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
import { EHR_1, EPISODE_1 } from "../../../tests/fixtures/launch-options";
import { createTokenHarness, type TokenHarness } from "../../../tests/fixtures/token-harness";
import { fixedClock } from "../clock";
import { verifyJwt } from "../jose/jwt";

let h: TokenHarness;
let challenge: string;

beforeAll(async () => {
  h = await createTokenHarness();
  challenge = await s256(VERIFIER);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Options of an embedded launch whose registered client is public, inside the simulated frame. */
function publicEhrInput(): Record<string, unknown> {
  const input = directEhrInput();
  const client = input["client"] as Record<string, unknown>;
  return { ...input, client: { ...client, auth: { type: "public" } } };
}

async function ehrCode(input: Record<string, unknown> = publicEhrInput()): Promise<string> {
  const launch = await h.launchValue(input);
  return h.codeFor(
    getRequest(`${AUTH_ORIGIN}/auth/authorize`, {
      response_type: "code",
      client_id: "my-app",
      redirect_uri: REDIRECT_URI,
      scope: "launch openid offline_access patient/composition-*.crud",
      state: "st-ehr",
      aud: `${AUTH_ORIGIN}/openehr/rest/v1`,
      launch,
      code_challenge: challenge,
      code_challenge_method: "S256",
      nonce: "n-ehr-1",
    }),
    { kind: "plain" },
  );
}

const exchange = (code: string) => ({
  grant_type: "authorization_code",
  code,
  redirect_uri: REDIRECT_URI,
  code_verifier: VERIFIER,
  client_id: "my-app",
});

describe("an EHR launch from authorize to token (SMART App Launch 2.2, Obtain access token)", () => {
  it("answers 200 with no-store, no-cache and any-origin headers (RFC 6749 §5.1)", async () => {
    const response = await h.postToken({ kind: "plain" }, exchange(await ehrCode()));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("returns the launch context, banner, style and every token (SMART on openEHR, Context Selection)", async () => {
    const response = await h.postToken({ kind: "plain" }, exchange(await ehrCode()));
    const body: Record<string, unknown> = await response.json();
    expect(Object.keys(body).sort()).toEqual(
      [
        "access_token",
        "token_type",
        "expires_in",
        "scope",
        "id_token",
        "refresh_token",
        "ehrId",
        "episodeId",
        "need_patient_banner",
        "smart_style_url",
      ].sort(),
    );
    expect(body).toMatchObject({
      token_type: "Bearer",
      expires_in: 3600,
      scope: "launch openid offline_access patient/composition-*.crud",
      ehrId: EHR_1,
      episodeId: EPISODE_1,
      need_patient_banner: false,
      smart_style_url: `${AUTH_ORIGIN}/smart-style/v1.json`,
    });
    expect(body).not.toHaveProperty("patient");
  });

  it("returns need_patient_banner true when the frame hides its banner (SMART App Launch 2.2, Launch context)", async () => {
    const hidden = { ...publicEhrInput(), frameBanner: "hidden" };
    const body: { access_token: string; need_patient_banner: unknown } = await (
      await h.postToken({ kind: "plain" }, exchange(await ehrCode(hidden)))
    ).json();
    expect(body.need_patient_banner).toBe(true);
    const { payload } = await verifyJwt(
      h.signing,
      body.access_token,
      { typ: "at+jwt", issuer: AUTH_ORIGIN, audience: `${AUTH_ORIGIN}/openehr/rest/v1` },
      fixedClock(T0),
    );
    expect(payload).toMatchObject({ need_patient_banner: true });
  });

  it("returns need_patient_banner true for an embedded launch outside the frame", async () => {
    const direct = { ...publicEhrInput(), simulateEhrFrame: false };
    const body: { need_patient_banner: unknown } = await (
      await h.postToken({ kind: "plain" }, exchange(await ehrCode(direct)))
    ).json();
    expect(body.need_patient_banner).toBe(true);
  });

  it("signs an RFC 9068 access token for the openEHR base with the context claims", async () => {
    const body: { access_token: string } = await (
      await h.postToken({ kind: "plain" }, exchange(await ehrCode()))
    ).json();
    const { header, payload } = await verifyJwt(
      h.signing,
      body.access_token,
      { typ: "at+jwt", issuer: AUTH_ORIGIN, audience: `${AUTH_ORIGIN}/openehr/rest/v1` },
      fixedClock(T0),
    );
    expect(header).toMatchObject({ typ: "at+jwt", alg: "RS256", kid: h.signing.current.kid });
    expect(Object.keys(payload).sort()).toEqual(
      [
        "iss",
        "sub",
        "aud",
        "client_id",
        "scope",
        "iat",
        "exp",
        "jti",
        "auth_time",
        "ehrId",
        "episodeId",
        "need_patient_banner",
        "fam",
        "grant_scope",
      ].sort(),
    );
    expect(payload).toMatchObject({
      sub: "practitioner-01",
      client_id: "my-app",
      iat: T0,
      exp: T0 + 3600,
      ehrId: EHR_1,
      episodeId: EPISODE_1,
      need_patient_banner: false,
      // NOTE: decision 2026-12-11 on #19: the refresh family and the token response scope travel
      // as private claims (RFC 9068 §2.2.2), read back by introspection.
      grant_scope: "launch openid offline_access patient/composition-*.crud",
    });
    expect(payload["fam"]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("puts in the scope claim only scopes with meaning at aud, and names UserInfo in aud for openid (RFC 9068 §2.2.3, §5)", async () => {
    const body: { access_token: string; scope: string } = await (
      await h.postToken({ kind: "plain" }, exchange(await ehrCode()))
    ).json();
    expect(body.scope).toBe("launch openid offline_access patient/composition-*.crud");
    expect(decodeJwt(body.access_token)).toMatchObject({
      aud: [`${AUTH_ORIGIN}/openehr/rest/v1`, `${AUTH_ORIGIN}/auth/userinfo`],
      scope: "openid patient/composition-*.crud",
    });
  });

  it("signs an id_token with sub, the client as aud and the nonce, and no context (OIDC Core §2)", async () => {
    const body: { id_token: string } = await (
      await h.postToken({ kind: "plain" }, exchange(await ehrCode()))
    ).json();
    const { header, payload } = await verifyJwt(
      h.signing,
      body.id_token,
      { typ: "JWT", issuer: AUTH_ORIGIN, audience: "my-app" },
      fixedClock(T0),
    );
    expect(header.typ).toBe("JWT");
    expect(payload).toEqual({
      iss: AUTH_ORIGIN,
      sub: "practitioner-01",
      aud: "my-app",
      auth_time: T0,
      nonce: "n-ehr-1",
      iat: T0,
      exp: T0 + 3600,
    });
  });

  it("issues a sealed refresh token the app cannot read (RFC 9700 §4.14.2)", async () => {
    const body: { refresh_token: string } = await (
      await h.postToken({ kind: "plain" }, exchange(await ehrCode()))
    ).json();
    expect(decodeProtectedHeader(body.refresh_token)).toMatchObject({
      alg: "dir",
      enc: "A256GCM",
      typ: "refresh+jwe",
    });
  });

  it("puts no secret, PKCE value or launch option in the response, and logs nothing", async () => {
    const error = vi.spyOn(console, "error");
    const warn = vi.spyOn(console, "warn");
    const response = await h.postToken({ kind: "plain" }, exchange(await ehrCode()));
    const text = await response.text();
    for (const leak of [VERIFIER, challenge, "redirectUris", "skipLogin", "code_challenge"]) {
      expect(text).not.toContain(leak);
    }
    const body: { access_token: string } = JSON.parse(text);
    expect(decodeJwt(body.access_token)).not.toHaveProperty("opt");
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("a standalone launch under a /sim/{code} issuer", () => {
  let simCode: string;
  let issuer: string;

  beforeAll(async () => {
    simCode = await h.simCode(directStandaloneInput());
    issuer = `${AUTH_ORIGIN}/sim/${simCode}`;
  });

  async function standaloneCode(scope: string): Promise<string> {
    return h.codeFor(
      getRequest(`${issuer}/auth/authorize`, {
        response_type: "code",
        client_id: "my-app",
        redirect_uri: REDIRECT_URI,
        scope,
        state: "st-standalone",
        aud: issuer,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }),
      { kind: "sim", code: simCode },
    );
  }

  it("returns ehrId with need_patient_banner true outside the EHR frame", async () => {
    const code = await standaloneCode("launch/patient patient/composition-*.rs");
    const response = await h.postToken({ kind: "sim", code: simCode }, exchange(code));
    expect(response.status).toBe(200);
    const body: Record<string, unknown> = await response.json();
    expect(body).toMatchObject({
      scope: "launch/patient patient/composition-*.rs",
      ehrId: EHR_1,
      need_patient_banner: true,
    });
    expect(body).not.toHaveProperty("episodeId");
    expect(body).not.toHaveProperty("id_token");
    expect(body).not.toHaveProperty("refresh_token");
  });

  it("names the /sim/{code} issuer in iss and its openEHR base in aud (OIDC Discovery 1.0 §4.3)", async () => {
    const code = await standaloneCode("launch/patient patient/composition-*.rs");
    const body: { access_token: string } = await (
      await h.postToken({ kind: "sim", code: simCode }, exchange(code))
    ).json();
    expect(decodeJwt(body.access_token)).toMatchObject({
      iss: issuer,
      aud: `${issuer}/openehr/rest/v1`,
      scope: "patient/composition-*.rs",
    });
  });

  it("returns episodeId when launch/episode is granted (SMART on openEHR, Token Response Parameters)", async () => {
    const options = { ...directStandaloneInput(), episodeId: EPISODE_1 };
    const episodeSim = await h.simCode(options);
    const episodeIssuer = `${AUTH_ORIGIN}/sim/${episodeSim}`;
    const code = await h.codeFor(
      getRequest(`${episodeIssuer}/auth/authorize`, {
        response_type: "code",
        client_id: "my-app",
        redirect_uri: REDIRECT_URI,
        scope: "launch/patient launch/episode patient/composition-*.rs",
        state: "st-episode",
        aud: episodeIssuer,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }),
      { kind: "sim", code: episodeSim },
      T0,
      new Set(["episode-context"]),
    );
    const body: Record<string, unknown> = await (
      await h.postToken({ kind: "sim", code: episodeSim }, exchange(code))
    ).json();
    expect(body).toMatchObject({ ehrId: EHR_1, episodeId: EPISODE_1 });
  });

  it("omits launch/episode from scope and leaves out episodeId when no EHR is in context (RFC 6749 §3.3)", async () => {
    const options = { ...directStandaloneInput(), episodeId: EPISODE_1 };
    const episodeSim = await h.simCode(options);
    const episodeIssuer = `${AUTH_ORIGIN}/sim/${episodeSim}`;
    const code = await h.codeFor(
      getRequest(`${episodeIssuer}/auth/authorize`, {
        response_type: "code",
        client_id: "my-app",
        redirect_uri: REDIRECT_URI,
        scope: "launch/episode user/composition-*.rs",
        state: "st-no-ehr",
        aud: episodeIssuer,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }),
      { kind: "sim", code: episodeSim },
      T0,
      new Set(["episode-context"]),
    );
    const body: Record<string, unknown> = await (
      await h.postToken({ kind: "sim", code: episodeSim }, exchange(code))
    ).json();
    expect(body).toMatchObject({ scope: "user/composition-*.rs" });
    expect(body).not.toHaveProperty("ehrId");
    expect(body).not.toHaveProperty("episodeId");
  });

  it("lowers expires_in and exp to the access token lifetime of the launch options", async () => {
    const shortSim = await h.simCode({ ...directStandaloneInput(), accessTokenLifetime: 600 });
    const shortIssuer = `${AUTH_ORIGIN}/sim/${shortSim}`;
    const code = await h.codeFor(
      getRequest(`${shortIssuer}/auth/authorize`, {
        response_type: "code",
        client_id: "my-app",
        redirect_uri: REDIRECT_URI,
        scope: "launch/patient patient/composition-*.rs",
        state: "st-short",
        aud: shortIssuer,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }),
      { kind: "sim", code: shortSim },
    );
    const body: { expires_in: number; access_token: string } = await (
      await h.postToken({ kind: "sim", code: shortSim }, exchange(code))
    ).json();
    expect(body.expires_in).toBe(600);
    expect(decodeJwt(body.access_token).exp).toBe(T0 + 600);
  });
});
