// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import {
  AUTH_ORIGIN,
  directEhrInput,
  directStandaloneInput,
  getRequest,
  locationQuery,
  REDIRECT_URI,
  s256,
  VERIFIER,
} from "../../../tests/fixtures/authorize";
import {
  type AuthorizeHarness,
  createAuthorizeHarness,
} from "../../../tests/fixtures/authorize-harness";
import { TEST_CLIENT_SECRET } from "../../../tests/fixtures/launch-options";
import type { AuthorizePath } from "./authorize";
import { MAX_NONCE_LENGTH } from "./checks";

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

const sim = () => ({ kind: "sim", code: simCode }) as const;

function params(extra: Record<string, string> = {}): Record<string, string> {
  return {
    response_type: "code",
    client_id: "my-app",
    redirect_uri: REDIRECT_URI,
    scope: "launch/patient patient/composition-*.rs openid",
    state: "st-1",
    aud: issuer,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...extra,
  };
}

const without = (name: string) => {
  const { [name]: _dropped, ...rest } = params();
  return rest;
};

/** Sends a request and returns the error redirect's query, checking it goes to the client. */
async function refusal(query: Record<string, string> | Request, path: AuthorizePath = sim()) {
  const request = query instanceof Request ? query : getRequest(`${issuer}/auth/authorize`, query);
  const response = await h.run(request, path);
  expect(response.status).toBe(302);
  expect(response.headers.get("location")?.startsWith(`${REDIRECT_URI}?`)).toBe(true);
  expect(response.headers.get("location")).not.toContain(TEST_CLIENT_SECRET);
  const location = locationQuery(response);
  expect(location.has("code")).toBe(false);
  return location;
}

async function expectError(query: Record<string, string>, error: string, mentions: string) {
  const location = await refusal(query);
  expect(location.get("error")).toBe(error);
  expect(location.get("error_description")).toContain(mentions);
  expect(location.get("state")).toBe(query["state"] ?? null);
}

describe("response_type (RFC 6749 §4.1.1; SMART on openEHR, Deprecated Flows)", () => {
  it("refuses a missing response_type with invalid_request", async () => {
    await expectError(without("response_type"), "invalid_request", "response_type is required");
  });

  it.each(["token", "id_token", "code id_token"])(
    "refuses response_type %s with unsupported_response_type",
    async (type) => {
      await expectError(params({ response_type: type }), "unsupported_response_type", type);
    },
  );

  it.each(["fragment", "form_post"])("refuses response_mode %s", async (mode) => {
    await expectError(params({ response_mode: mode }), "invalid_request", "response_mode");
  });
});

describe("state (SMART App Launch 2.2, Obtain authorization code)", () => {
  it("refuses a missing state with invalid_request and no state", async () => {
    await expectError(without("state"), "invalid_request", "state is required");
  });

  it("refuses a repeated state without echoing either value (RFC 6749 §3.1)", async () => {
    const query = `${new URLSearchParams(params()).toString()}&state=other`;
    const location = await refusal(new Request(`${issuer}/auth/authorize?${query}`));
    expect(location.get("error")).toBe("invalid_request");
    expect(location.get("state")).toBeNull();
  });
});

describe("a parameter sent twice (RFC 6749 §3.1)", () => {
  it("refuses a repeated scope with invalid_request naming it", async () => {
    const query = `${new URLSearchParams(params()).toString()}&scope=openid`;
    const location = await refusal(new Request(`${issuer}/auth/authorize?${query}`));
    expect(location.get("error")).toBe("invalid_request");
    expect(location.get("error_description")).toContain("scope is sent more than once");
    expect(location.get("state")).toBe("st-1");
  });
});

describe("scope (RFC 6749 §3.3; SMART on openEHR, Scopes)", () => {
  it("refuses a missing scope with invalid_scope (RFC 6749 §3.3)", async () => {
    await expectError(without("scope"), "invalid_scope", "scope is required");
  });

  it("refuses letters out of order with invalid_scope", async () => {
    await expectError(
      params({ scope: "launch/patient patient/composition-*.sr" }),
      "invalid_scope",
      "patient/composition-*.sr",
    );
  });

  it("refuses patient/ scopes without a launch scope (decision D7)", async () => {
    await expectError(
      params({ scope: "patient/composition-*.rs" }),
      "invalid_scope",
      "patient/ scopes need launch or launch/patient",
    );
  });

  it("refuses system/ scopes in the authorization code flow", async () => {
    await expectError(params({ scope: "system/composition-*.rs" }), "invalid_scope", "system/");
  });

  it("refuses the launch scope without the launch parameter with invalid_request", async () => {
    await expectError(
      params({ scope: "launch patient/composition-*.rs" }),
      "invalid_request",
      "launch request parameter",
    );
  });

  it("refuses the launch parameter without the launch scope (SMART on openEHR, Embedded iFrame Launch)", async () => {
    const launch = await h.launchValue(directEhrInput());
    const location = await refusal(
      getRequest(`${AUTH_ORIGIN}/auth/authorize`, {
        ...params({ launch, aud: AUTH_ORIGIN, scope: "patient/composition-*.r launch/patient" }),
      }),
      { kind: "plain" },
    );
    expect(location.get("error")).toBe("invalid_scope");
    expect(location.get("error_description")).toContain("scope must include launch");
  });
});

describe("aud (SMART App Launch 2.2; decision D9)", () => {
  it("refuses a missing aud with invalid_request naming both accepted values", async () => {
    const location = await refusal(without("aud"));
    expect(location.get("error")).toBe("invalid_request");
    expect(location.get("error_description")).toContain(issuer);
    expect(location.get("error_description")).toContain(`${issuer}/openehr/rest/v1`);
  });

  it.each([
    ["the plain origin", AUTH_ORIGIN],
    ["a trailing slash", `${AUTH_ORIGIN}/sim/SIM/`],
    ["a FHIR base", `${AUTH_ORIGIN}/sim/SIM/fhir`],
  ])("refuses aud as %s", async (_, aud) => {
    const value = aud.replace("SIM", simCode);
    await expectError(params({ aud: value }), "invalid_request", "aud");
  });
});

describe("PKCE (SMART App Launch 2.2, Considerations for PKCE Support; RFC 7636; decision D8)", () => {
  it("refuses a missing code_challenge with invalid_request (RFC 7636 §4.4.1)", async () => {
    const { code_challenge: _c, code_challenge_method: _m, ...rest } = params();
    await expectError(rest, "invalid_request", "code_challenge is required");
  });

  it("refuses code_challenge_method plain", async () => {
    await expectError(params({ code_challenge_method: "plain" }), "invalid_request", "S256 only");
  });

  it("refuses a challenge without a method, which means plain (RFC 7636 §4.3)", async () => {
    await expectError(
      without("code_challenge_method"),
      "invalid_request",
      "code_challenge_method is required",
    );
  });

  it("refuses a method without a challenge", async () => {
    await expectError(without("code_challenge"), "invalid_request", "without code_challenge");
  });

  it.each([
    ["42 characters", "a".repeat(42)],
    ["44 characters", "a".repeat(44)],
    ["padding", `${"a".repeat(42)}=`],
    ["a non-canonical last character", `${"A".repeat(42)}B`],
  ])("refuses an S256 challenge of %s (RFC 7636 §4.2)", async (_, value) => {
    await expectError(params({ code_challenge: value }), "invalid_request", "43 characters");
  });

  it("refuses an open (public) client without a challenge", async () => {
    const {
      code_challenge: _c,
      code_challenge_method: _m,
      ...rest
    } = params({
      aud: AUTH_ORIGIN,
      scope: "openid",
    });
    const plain = await refusal(getRequest(`${AUTH_ORIGIN}/auth/authorize`, rest), {
      kind: "plain",
    });
    expect(plain.get("error")).toBe("invalid_request");
    expect(plain.get("error_description")).toContain("code_challenge is required");
  });
});

describe("OpenID Connect parameters with openid (OIDC Core 1.0 §3.1.2.1, §6)", () => {
  it("refuses request with request_not_supported", async () => {
    await expectError(params({ request: "eyJ.e30." }), "request_not_supported", "request");
  });

  it("refuses request_uri with request_uri_not_supported", async () => {
    await expectError(
      params({ request_uri: "https://app.example.test/r" }),
      "request_uri_not_supported",
      "request_uri",
    );
  });

  it("refuses prompt=none with another value", async () => {
    await expectError(params({ prompt: "none login" }), "invalid_request", "none");
  });

  it.each(["-1", "1.5", "ten", "12345678901"])("refuses max_age %s", async (age) => {
    await expectError(params({ max_age: age }), "invalid_request", "max_age");
  });

  it(`refuses a nonce over ${MAX_NONCE_LENGTH} characters`, async () => {
    await expectError(
      params({ nonce: "n".repeat(MAX_NONCE_LENGTH + 1) }),
      "invalid_request",
      "nonce",
    );
  });
});

describe("the error redirect", () => {
  it("keeps the query of the registered redirect URI (RFC 6749 §3.1.2)", async () => {
    const uri = "https://app.example.test/cb?tenant=a";
    const response = await h.run(
      getRequest(`${issuer}/auth/authorize`, params({ redirect_uri: uri, response_type: "token" })),
      sim(),
    );
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("tenant")).toBe("a");
    expect(location.searchParams.get("error")).toBe("unsupported_response_type");
  });

  it("percent-encodes characters error_description may not hold (RFC 6749 §4.1.2.1)", async () => {
    const location = await refusal(params({ response_type: 'to"ken\\' }));
    const description = location.get("error_description") ?? "";
    expect(description).toContain("to%22ken%5C");
    expect(description).toMatch(/^[\x20-\x21\x23-\x5B\x5D-\x7E]+$/);
  });

  it("answers a POST with 303 See Other (RFC 9700 §4.12)", async () => {
    const response = await h.run(
      new Request(`${issuer}/auth/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
        body: new URLSearchParams(without("state")).toString(),
      }),
      sim(),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  });
});
