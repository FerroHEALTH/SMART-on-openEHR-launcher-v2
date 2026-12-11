// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { base64url, exportSPKI, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUTH_ORIGIN, REDIRECT_URI, T0, VERIFIER } from "../../../tests/fixtures/authorize";
import { createIntrospectHarness } from "../../../tests/fixtures/introspect";
import { ehrLaunchInput } from "../../../tests/fixtures/launch-options";
import { testOrigin } from "../../../tests/fixtures/origin";
import {
  createProxyHarness,
  PROXY_BASE,
  PROXY_ORIGIN,
  PROXY_T0,
  type ProxyHarness,
} from "../../../tests/fixtures/proxy-harness";
import { STUB_EHR } from "../../../tests/fixtures/stub-cdr";
import { fixedClock } from "../clock";
import { seal } from "../jose/seal";
import { generateSigningKey } from "../keys/signing-key";
import { serveProxy } from "./proxy";

let harness: ProxyHarness;

beforeAll(async () => {
  harness = await createProxyHarness();
});

afterAll(() => harness.close());

const EHR = `/ehr/${STUB_EHR.active}`;

async function expectChallenge(
  response: Response,
  status: number,
  error: string | undefined,
  description?: string,
) {
  expect(response.status).toBe(status);
  const challenge = response.headers.get("www-authenticate") ?? "";
  expect(challenge.startsWith(`Bearer realm="${PROXY_BASE}"`)).toBe(true);
  const body: Record<string, string> = await response.json();
  if (error === undefined) {
    expect(challenge).toBe(`Bearer realm="${PROXY_BASE}"`);
    expect(body).toEqual({});
  } else {
    expect(challenge).toContain(`error="${error}"`);
    expect(body["error"]).toBe(error);
  }
  if (description !== undefined) expect(body["error_description"]).toContain(description);
  expect(response.headers.get("access-control-allow-origin")).toBe("*");
}

function forwarded(): number {
  return harness.stub.received.length;
}

describe("the proxy reads the bearer token from the Authorization header only (RFC 6750 §2.1)", () => {
  it("answers no token with 401 and a bare Bearer challenge (RFC 6750 §3.1)", async () => {
    const before = forwarded();
    await expectChallenge(await harness.call("GET", EHR, { token: null }), 401, undefined);
    expect(forwarded()).toBe(before);
  });

  it("answers another scheme with 401 and no error code (RFC 6750 §3.1)", async () => {
    const response = await harness.call("GET", EHR, {
      token: null,
      headers: { Authorization: "Basic dXNlcjpwYXNz" },
    });
    await expectChallenge(response, 401, undefined);
  });

  it("refuses a Bearer header that is not one b64token with 400 invalid_request", async () => {
    const response = await harness.call("GET", EHR, {
      token: null,
      headers: { Authorization: "Bearer a b" },
    });
    await expectChallenge(response, 400, "invalid_request", "b64token");
  });

  it("refuses access_token in the query with 400 invalid_request (RFC 6750 §3.1)", async () => {
    const token = await harness.token({ scope: "user/composition-*.r" });
    const response = await harness.call("GET", `${EHR}?access_token=${token}`, { token: null });
    await expectChallenge(response, 400, "invalid_request", "access_token");
  });

  it("answers access_token in a form body with no header 401 and a bare challenge (RFC 6750 §3.1, P8)", async () => {
    const before = forwarded();
    const response = await harness.call("POST", `${EHR}/composition`, {
      token: null,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "access_token=x",
    });
    expect(response.headers.get("www-authenticate")).toBe(`Bearer realm="${PROXY_BASE}"`);
    await expectChallenge(response, 401, undefined);
    expect(forwarded()).toBe(before);
  });

  it("refuses access_token in a form body next to the header with 400 invalid_request (RFC 6750 §2.2)", async () => {
    const response = await harness.call("POST", `${EHR}/composition`, {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "access_token=abc",
    });
    await expectChallenge(response, 400, "invalid_request", "more than one way");
  });
});

describe("the proxy validates the access token (RFC 9068 §4)", () => {
  it("forwards a valid token whose aud is the base", async () => {
    const response = await harness.call("GET", EHR);
    expect(response.status).toBe(200);
  });

  it("accepts an aud array that contains the base (RFC 9068 §4, decision T7)", async () => {
    const token = await harness.token({ aud: [PROXY_BASE, `${PROXY_ORIGIN}/auth/userinfo`] });
    expect((await harness.call("GET", EHR, { token })).status).toBe(200);
  });

  it.each([
    ["an aud string that names another resource", { aud: `${PROXY_ORIGIN}/auth/userinfo` }],
    ["an aud array without the base", { aud: [`${PROXY_ORIGIN}/auth/userinfo`] }],
  ])("refuses %s with 401 invalid_token", async (_, claims) => {
    const token = await harness.token(claims);
    await expectChallenge(await harness.call("GET", EHR, { token }), 401, "invalid_token", "aud");
  });

  it("refuses a token of another issuer with 401 invalid_token", async () => {
    const token = await harness.token({ iss: "https://other.example.test" });
    await expectChallenge(await harness.call("GET", EHR, { token }), 401, "invalid_token", "iss");
  });

  it("refuses an id_token, whose typ is JWT (RFC 9068 §4, RFC 8725 §3.11)", async () => {
    const token = await harness.token({}, harness.signing, "JWT");
    await expectChallenge(await harness.call("GET", EHR, { token }), 401, "invalid_token", "typ");
  });

  it("refuses a token signed by another key", async () => {
    const other = { current: await generateSigningKey() };
    const token = await harness.token({}, other);
    await expectChallenge(await harness.call("GET", EHR, { token }), 401, "invalid_token");
  });

  it("refuses a token with an altered payload", async () => {
    const [header, , signature] = (await harness.token()).split(".");
    const payload = base64url.encode(
      JSON.stringify({ iss: PROXY_ORIGIN, aud: PROXY_BASE, scope: "system/composition-*.cruds" }),
    );
    const token = `${header}.${payload}.${signature}`;
    await expectChallenge(await harness.call("GET", EHR, { token }), 401, "invalid_token");
  });

  it("refuses an alg none token (RFC 9068 §4)", async () => {
    const header = base64url.encode(JSON.stringify({ alg: "none", typ: "at+jwt" }));
    const payload = base64url.encode(JSON.stringify({ iss: PROXY_ORIGIN, aud: PROXY_BASE }));
    const token = `${header}.${payload}.`;
    await expectChallenge(await harness.call("GET", EHR, { token }), 401, "invalid_token");
  });

  it("accepts a token one second before exp and refuses it at exp (RFC 7519 §4.1.4)", async () => {
    const token = await harness.token();
    const before = await harness.call(
      "GET",
      EHR,
      { token },
      { clock: fixedClock(PROXY_T0 + 3599) },
    );
    expect(before.status).toBe(200);
    const at = await harness.call("GET", EHR, { token }, { clock: fixedClock(PROXY_T0 + 3600) });
    await expectChallenge(at, 401, "invalid_token", "expired");
  });

  it("refuses an HS256 token keyed with the RSA public key (RFC 8725 §3.1)", async () => {
    const pem = await exportSPKI(harness.signing.current.publicKey);
    const token = await new SignJWT({
      iss: PROXY_ORIGIN,
      sub: "practitioner-01",
      aud: PROXY_BASE,
      client_id: "my-app",
      scope: "system/composition-*.cruds",
    })
      .setProtectedHeader({ alg: "HS256", typ: "at+jwt", kid: harness.signing.current.kid })
      .setIssuedAt(PROXY_T0)
      .setExpirationTime(PROXY_T0 + 3600)
      .sign(new TextEncoder().encode(pem));
    const before = forwarded();
    await expectChallenge(await harness.call("GET", EHR, { token }), 401, "invalid_token");
    expect(forwarded()).toBe(before);
  });

  it("refuses a token before its nbf (RFC 7519 §4.1.5)", async () => {
    const token = await harness.token({ nbf: PROXY_T0 + 60 });
    await expectChallenge(await harness.call("GET", EHR, { token }), 401, "invalid_token", "nbf");
  });

  it("refuses a scope claim that does not parse", async () => {
    const token = await harness.token({ scope: "user/composition-*.rc" });
    await expectChallenge(await harness.call("GET", EHR, { token }), 401, "invalid_token", "scope");
  });

  it("refuses a token without client_id", async () => {
    const token = await harness.token({ client_id: undefined });
    await expectChallenge(
      await harness.call("GET", EHR, { token }),
      401,
      "invalid_token",
      "client_id",
    );
  });

  it.each([
    ["a line break", "my-app\nforged"],
    ["a character outside VSCHAR", "my-appé"],
  ])("refuses a client_id with %s (RFC 6749 Appendix A.1)", async (_, clientId) => {
    const token = await harness.token({ client_id: clientId });
    await expectChallenge(
      await harness.call("GET", EHR, { token }),
      401,
      "invalid_token",
      "client_id",
    );
  });

  it("treats a token with no scope claim as holding no resource scope", async () => {
    const token = await harness.token({ scope: undefined });
    const response = await harness.call("GET", EHR, { token });
    expect(response.status).toBe(403);
  });
});

describe("the proxy under a /sim/{code} issuer", () => {
  async function simCode() {
    return seal(
      harness.sealing,
      { typ: "sim+jwe", claims: { opt: ehrLaunchInput() }, lifetimeSeconds: 86_400 },
      fixedClock(PROXY_T0),
    );
  }

  it("forwards a token whose iss is the /sim/{code} issuer", async () => {
    const code = await simCode();
    const issuer = `${PROXY_ORIGIN}/sim/${code}`;
    const token = await harness.token({ iss: issuer, aud: `${issuer}/openehr/rest/v1` });
    const response = await harness.call("GET", EHR, {
      token,
      prefix: `/sim/${code}/openehr/rest/v1`,
      issuerPath: { kind: "sim", code },
    });
    expect(response.status).toBe(200);
  });

  it("refuses a token of the plain issuer under a /sim/{code} issuer", async () => {
    const code = await simCode();
    const response = await harness.call("GET", EHR, {
      prefix: `/sim/${code}/openehr/rest/v1`,
      issuerPath: { kind: "sim", code },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      `realm="${PROXY_ORIGIN}/sim/${code}/openehr/rest/v1"`,
    );
  });

  it("answers 404 for a /sim/{code} that does not open, and forwards nothing", async () => {
    const before = forwarded();
    const response = await harness.call("GET", EHR, {
      prefix: "/sim/not-a-code/openehr/rest/v1",
      issuerPath: { kind: "sim", code: "not-a-code" },
    });
    expect(response.status).toBe(404);
    expect(forwarded()).toBe(before);
  });
});

describe("the proxy refuses the access tokens of a revoked grant (RFC 6749 §4.1.2)", () => {
  it("answers 401 invalid_token once the code that issued the token is replayed", async () => {
    const x = await createIntrospectHarness();
    const { code, body } = await x.grant("public");
    const issuer = x.issuers.public;
    const context = harness.context({
      origin: testOrigin(AUTH_ORIGIN),
      sealing: x.h.sealing,
      signing: x.h.signing,
      clock: fixedClock(T0),
      spent: x.h.spent,
    });
    const call = () =>
      serveProxy(
        new Request(`${issuer.iss}/openehr/rest/v1/`, {
          method: "OPTIONS",
          headers: { Authorization: `Bearer ${body.access_token}` },
        }),
        issuer.path,
        context,
      );
    expect((await call()).status).toBe(200);
    const replay = await x.h.postToken(issuer.path, {
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: VERIFIER,
      client_id: "my-app",
    });
    expect(replay.status).toBe(400);
    const before = forwarded();
    const response = await call();
    expect(response.status).toBe(401);
    const challenge = response.headers.get("www-authenticate") ?? "";
    expect(challenge.startsWith(`Bearer realm="${issuer.iss}/openehr/rest/v1"`)).toBe(true);
    expect(challenge).toContain('error="invalid_token"');
    const answer: Record<string, string> = await response.json();
    expect(answer["error"]).toBe("invalid_token");
    expect(answer["error_description"]).toContain("revoked grant");
    expect(forwarded()).toBe(before);
  });
});
