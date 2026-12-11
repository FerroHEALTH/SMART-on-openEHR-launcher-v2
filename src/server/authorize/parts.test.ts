// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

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
import {
  type AuthorizeHarness,
  createAuthorizeHarness,
} from "../../../tests/fixtures/authorize-harness";
import { EHR_1 } from "../../../tests/fixtures/launch-options";
import { fixedClock } from "../clock";
import { seal } from "../jose/seal";
import { decodeAuthorizationCode } from "./code";
import { toErrorDescription } from "./outcome";
import { collectParameters } from "./parameters";
import { stepsPlaceholderResponse, toResponse, withQuery } from "./response";
import { cookieValue, SESSION_COOKIE } from "./session";

let h: AuthorizeHarness;

beforeAll(async () => {
  h = await createAuthorizeHarness();
});

describe("collectParameters (RFC 6749 §3.1)", () => {
  it("treats an empty value as absent and ignores parameters it does not read", () => {
    const collected = collectParameters(new URLSearchParams("state=&state=s&scope=&foo=1&foo=2"));
    expect(collected).toEqual({ values: { state: "s" }, repeated: [] });
  });

  it("names each parameter sent twice with a value", () => {
    const collected = collectParameters(new URLSearchParams("scope=a&scope=b&state=1"));
    expect(collected.repeated).toEqual(["scope"]);
    expect(collected.values).toEqual({ state: "1" });
  });
});

describe("toErrorDescription (RFC 6749 §4.1.2.1)", () => {
  it("percent-encodes the quote, the backslash, controls and non-ASCII as UTF-8", () => {
    expect(toErrorDescription('a"b\\c\ndé')).toBe("a%22b%5Cc%0Ad%C3%A9");
  });
});

describe("withQuery (RFC 6749 §3.1.2)", () => {
  it.each([
    ["https://a.example.test/cb", "https://a.example.test/cb?code=x"],
    ["https://a.example.test/cb?", "https://a.example.test/cb?code=x"],
    ["https://a.example.test/cb?t=1", "https://a.example.test/cb?t=1&code=x"],
    ["https://a.example.test/cb?t=1&", "https://a.example.test/cb?t=1&code=x"],
  ])("adds to %s", (uri, expected) => {
    expect(withQuery(uri, { code: "x" })).toBe(expected);
  });
});

describe("cookieValue (RFC 6265 §5.4)", () => {
  it("reads one cookie among others and refuses a repeated or absent one", () => {
    expect(cookieValue(`a=1; ${SESSION_COOKIE}=v; b=2`, SESSION_COOKIE)).toBe("v");
    expect(cookieValue(`${SESSION_COOKIE}=v; ${SESSION_COOKIE}=w`, SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue("a=1", SESSION_COOKIE)).toBeUndefined();
    expect(cookieValue(null, SESSION_COOKIE)).toBeUndefined();
  });
});

describe("decodeAuthorizationCode", () => {
  it("refuses another sealed artefact as a code (RFC 8725 §3.11)", async () => {
    const other = await seal(
      h.sealing,
      { typ: "session+jwe", claims: {}, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    expect(await decodeAuthorizationCode(h.sealing, other, fixedClock(T0))).toMatchObject({
      ok: false,
      error: { kind: "refused-artefact", reason: "wrong-typ" },
    });
  });

  it("refuses a code whose claims the launcher does not issue", async () => {
    const code = await seal(
      h.sealing,
      { typ: "code+jwe", claims: { client_id: "my-app" }, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    expect(await decodeAuthorizationCode(h.sealing, code, fixedClock(T0))).toMatchObject({
      ok: false,
      error: { kind: "malformed" },
    });
  });

  it("refuses a code whose launch options fail their schema", async () => {
    const code = await seal(
      h.sealing,
      {
        typ: "code+jwe",
        claims: {
          jti: crypto.randomUUID(),
          iss: AUTH_ORIGIN,
          client_id: "my-app",
          redirect_uri: REDIRECT_URI,
          scope: "openid",
          sub: "practitioner-01",
          auth_time: T0,
          opt: { launchType: "ehr" },
        },
        lifetimeSeconds: 60,
      },
      fixedClock(T0),
    );
    expect(await decodeAuthorizationCode(h.sealing, code, fixedClock(T0))).toMatchObject({
      ok: false,
      error: { kind: "malformed" },
    });
  });
});

describe("the steps placeholder (#21)", () => {
  it("answers 501 with a page that says it is a simulation step not built yet", async () => {
    const response = stepsPlaceholderResponse();
    expect(response.status).toBe(501);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const html = await response.text();
    expect(html).toContain("<title>Simulated sign-in not available");
    expect(html).toContain("synthetic demo data only");
  });

  it("is where an interaction outcome redirects", () => {
    const response = toResponse(
      { kind: "interaction", location: `${AUTH_ORIGIN}/auth/steps?state=s`, steps: ["sign-in"] },
      "GET",
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${AUTH_ORIGIN}/auth/steps?state=s`);
  });
});

describe("a patient session", () => {
  it("signs in the patient whose EHR the options offer", async () => {
    const input = {
      ...directStandaloneInput(),
      userType: "patient",
      practitionerIds: [],
      skipLogin: false,
    };
    const code = await h.simCode(input);
    const iss = `${AUTH_ORIGIN}/sim/${code}`;
    const token = await seal(
      h.sealing,
      {
        typ: "session+jwe",
        claims: { sub: EHR_1, userType: "patient", auth_time: T0, consents: [] },
        lifetimeSeconds: 60,
      },
      fixedClock(T0),
    );
    const request = getRequest(
      `${iss}/auth/authorize`,
      {
        response_type: "code",
        client_id: "my-app",
        redirect_uri: REDIRECT_URI,
        scope: "launch/patient patient/composition-*.rs",
        state: "s",
        aud: iss,
        code_challenge: await s256(VERIFIER),
        code_challenge_method: "S256",
      },
      { Cookie: `${SESSION_COOKIE}=${token}` },
    );
    const outcome = await h.outcome(request, { kind: "sim", code });
    expect(outcome).toMatchObject({ kind: "code-redirect" });
  });
});
