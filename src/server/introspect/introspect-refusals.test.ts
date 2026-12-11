// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import { AUTH_ORIGIN, REDIRECT_URI, T0, VERIFIER } from "../../../tests/fixtures/authorize";
import {
  assertionForm,
  basic,
  bearer,
  createIntrospectHarness,
  type IntrospectHarness,
  type TestIssuer,
} from "../../../tests/fixtures/introspect";
import { TEST_CLIENT_SECRET } from "../../../tests/fixtures/launch-options";
import { serveIntrospection } from "./serve";

let x: IntrospectHarness;
let token: string;

beforeAll(async () => {
  x = await createIntrospectHarness();
  token = (await x.grant("public")).body.access_token;
});

const REALM = `${AUTH_ORIGIN}/auth/introspect`;
const PLAIN: TestIssuer = { path: { kind: "plain" }, iss: AUTH_ORIGIN };

async function expectError(
  response: Response,
  status: number,
  error: string,
  says: string,
): Promise<{ error: string; error_description: string }> {
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body: { error: string; error_description: string } = await response.json();
  expect(body.error).toBe(error);
  expect(body.error_description).toContain(says);
  return body;
}

describe("the request itself (RFC 7662 §2.1)", () => {
  it("answers a GET with 405 and Allow: POST, OPTIONS (RFC 7662 §4)", async () => {
    const response = await x.post(x.issuers.public, {}, { method: "GET", headers: bearer(token) });
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
    await expectError(response, 405, "invalid_request", "POST only");
  });

  it("answers 404 under a /sim/{code} that does not open, as discovery does", async () => {
    const response = await serveIntrospection(
      new Request(`${AUTH_ORIGIN}/sim/not-a-code/auth/introspect`, { method: "POST" }),
      { kind: "sim", code: "not-a-code" },
      { ...x.h.tokenContext(T0), features: new Set(["introspection"]) },
    );
    await expectError(response, 404, "invalid_request", "no issuer");
  });

  it("refuses a body that is not form-encoded with invalid_request", async () => {
    const response = await serveIntrospection(
      new Request(`${x.issuers.public.iss}/auth/introspect`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...bearer(token) },
        body: JSON.stringify({ token }),
      }),
      x.issuers.public.path,
      { ...x.h.tokenContext(T0), features: new Set(["introspection"]) },
    );
    await expectError(response, 400, "invalid_request", "application/x-www-form-urlencoded");
  });

  it("refuses a repeated token with invalid_request (RFC 6749 §3.2)", async () => {
    const response = await serveIntrospection(
      new Request(`${x.issuers.public.iss}/auth/introspect`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", ...bearer(token) },
        body: `token=${token}&token=${token}`,
      }),
      x.issuers.public.path,
      { ...x.h.tokenContext(T0), features: new Set(["introspection"]) },
    );
    await expectError(response, 400, "invalid_request", "token is sent more than once");
  });

  it("refuses a body over 16 KiB with invalid_request", async () => {
    const response = await x.post(
      x.issuers.public,
      { token: "a".repeat(17_000) },
      { headers: bearer(token) },
    );
    await expectError(response, 400, "invalid_request", "over the limit");
  });

  it("refuses an authorized request without token with invalid_request (RFC 7662 §2.1)", async () => {
    const response = await x.post(x.issuers.public, {}, { headers: bearer(token) });
    await expectError(response, 400, "invalid_request", "token is required");
  });
});

describe("a caller without authorization (RFC 7662 §2.1, §4)", () => {
  it("refuses a request with no credential with 401 invalid_client and a Bearer challenge", async () => {
    const response = await x.post(x.issuers.public, { token });
    expect(response.headers.get("www-authenticate")).toBe(`Bearer realm="${REALM}"`);
    await expectError(response, 401, "invalid_client", "no credential");
  });

  it("checks the caller before the token, so a missing token without credential is 401", async () => {
    const response = await x.post(x.issuers.public, {});
    await expectError(response, 401, "invalid_client", "no credential");
  });

  it("refuses a public client's client_id alone with 401 invalid_client", async () => {
    const response = await x.post(x.issuers.public, { token, client_id: "my-app" });
    await expectError(response, 401, "invalid_client", "client_id my-app alone");
  });

  it("refuses a scheme other than Basic or Bearer with 401 invalid_client", async () => {
    const response = await x.post(
      x.issuers.public,
      { token },
      { headers: { Authorization: "Digest username=x" } },
    );
    await expectError(response, 401, "invalid_client", "Digest");
  });
});

describe("a bearer token that authorizes the call (RFC 7662 §2.3; RFC 6750 §3)", () => {
  async function expectInvalidToken(response: Response, says: string): Promise<void> {
    const header = response.headers.get("www-authenticate") ?? "";
    expect(header.startsWith(`Bearer realm="${REALM}", error="invalid_token"`)).toBe(true);
    await expectError(response, 401, "invalid_token", says);
  }

  it("refuses an expired bearer token with 401 invalid_token", async () => {
    const response = await x.post(
      x.issuers.public,
      { token },
      { at: T0 + 3600, headers: bearer(token) },
    );
    await expectInvalidToken(response, "has expired");
  });

  it("refuses a bearer token of another issuer with 401 invalid_token", async () => {
    const other = (await x.grant("symmetric")).body.access_token;
    const response = await x.post(x.issuers.public, { token }, { headers: bearer(other) });
    await expectInvalidToken(response, "not active");
  });

  it("refuses a refresh token as the bearer token with 401 invalid_token", async () => {
    const { refresh_token } = (await x.grant("public")).body;
    const response = await x.post(x.issuers.public, { token }, { headers: bearer(refresh_token) });
    await expectInvalidToken(response, "not active");
  });

  it("refuses a bearer token whose family is revoked with 401 invalid_token", async () => {
    const { code, body } = await x.grant("public");
    await x.h.postToken(x.issuers.public.path, {
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: VERIFIER,
      client_id: "my-app",
    });
    const response = await x.post(
      x.issuers.public,
      { token },
      { headers: bearer(body.access_token) },
    );
    await expectInvalidToken(response, "revoked");
  });

  it("refuses a malformed Bearer header with 400 invalid_request and a challenge (RFC 6750 §2.1)", async () => {
    const response = await x.post(
      x.issuers.public,
      { token },
      { headers: { Authorization: "Bearer two tokens" } },
    );
    expect(response.headers.get("www-authenticate")).toContain('error="invalid_request"');
    await expectError(response, 400, "invalid_request", "Bearer <token>");
  });

  it("refuses a bearer token next to a client credential with invalid_request (RFC 6749 §2.3)", async () => {
    const response = await x.post(
      x.issuers.public,
      { token, client_id: "my-app", client_secret: "secret" },
      { headers: bearer(token) },
    );
    await expectError(response, 400, "invalid_request", "use one method");
  });
});

describe("a client credential (RFC 7662 §2.3; RFC 6749 §5.2)", () => {
  it("refuses Basic at an issuer that registers no confidential client with 401 and a Basic challenge", async () => {
    const response = await x.post(PLAIN, { token }, { headers: basic("my-app", "secret") });
    expect(response.headers.get("www-authenticate")).toBe(`Basic realm="${REALM}"`);
    await expectError(response, 401, "invalid_client", "register no confidential client");
  });

  it("refuses Basic at an issuer whose registered client is public with 401", async () => {
    const response = await x.post(
      x.issuers.public,
      { token },
      { headers: basic("my-app", "secret") },
    );
    await expectError(response, 401, "invalid_client", "register no confidential client");
  });

  it("refuses a wrong secret with 401 and echoes neither secret", async () => {
    const response = await x.post(
      x.issuers.symmetric,
      { token },
      { headers: basic("my-app", "wrong-secret") },
    );
    expect(response.headers.get("www-authenticate")).toBe(`Basic realm="${REALM}"`);
    const body = await expectError(response, 401, "invalid_client", "client_secret");
    expect(JSON.stringify(body)).not.toContain("wrong-secret");
    expect(JSON.stringify(body)).not.toContain(TEST_CLIENT_SECRET);
  });

  it("refuses Basic credentials of another client with 401", async () => {
    const response = await x.post(
      x.issuers.symmetric,
      { token },
      { headers: basic("other-app", TEST_CLIENT_SECRET) },
    );
    await expectError(response, 401, "invalid_client", "client other-app is not the client");
  });

  it("refuses a form client_id that differs from the Basic client id with 401", async () => {
    const response = await x.post(
      x.issuers.symmetric,
      { token, client_id: "other-app" },
      { headers: basic("my-app", TEST_CLIENT_SECRET) },
    );
    await expectError(response, 401, "invalid_client", "does not match");
  });

  it("refuses client_secret_post with 401 invalid_client naming client_secret_basic", async () => {
    const response = await x.post(x.issuers.symmetric, {
      token,
      client_id: "my-app",
      client_secret: TEST_CLIENT_SECRET,
    });
    expect(response.headers.get("www-authenticate")).toBe(`Bearer realm="${REALM}"`);
    await expectError(response, 401, "invalid_client", "client_secret_basic");
  });

  it("refuses Basic from a confidential-asymmetric client with 401 naming private_key_jwt", async () => {
    const response = await x.post(
      x.issuers.asymmetric,
      { token },
      { headers: basic("my-app", "secret") },
    );
    await expectError(response, 401, "invalid_client", "private_key_jwt");
  });

  it("refuses an assertion whose aud is not the token endpoint with 401 (RFC 7523 §3)", async () => {
    const value = await x.assertion({ aud: `${x.issuers.asymmetric.iss}/auth/introspect` });
    const response = await x.post(x.issuers.asymmetric, { token, ...assertionForm(value) });
    await expectError(response, 401, "invalid_client", "aud");
  });

  it("refuses a replayed assertion with 401 (SMART App Launch 2.2, client-confidential-asymmetric)", async () => {
    const value = await x.assertion();
    const first = await x.post(x.issuers.asymmetric, { token, ...assertionForm(value) });
    expect(first.status).toBe(200);
    const again = await x.post(x.issuers.asymmetric, { token, ...assertionForm(value) });
    await expectError(again, 401, "invalid_client", "jti");
  });

  it("refuses an assertion without client_assertion_type with 401 invalid_client (RFC 7521 §4.2.1)", async () => {
    const response = await x.post(x.issuers.asymmetric, {
      token,
      client_assertion: await x.assertion(),
    });
    expect(response.headers.get("www-authenticate")).toBe(`Bearer realm="${REALM}"`);
    await expectError(response, 401, "invalid_client", "client_assertion_type is required");
  });

  it("refuses an assertion of an unsupported type with 401 invalid_client", async () => {
    const response = await x.post(x.issuers.asymmetric, {
      token,
      client_assertion: await x.assertion(),
      client_assertion_type: "urn:example:other",
    });
    await expectError(response, 401, "invalid_client", "not supported");
  });

  it("refuses an assertion at a symmetric issuer with 401 naming client_secret_basic", async () => {
    const response = await x.post(x.issuers.symmetric, {
      token,
      ...assertionForm(await x.assertion()),
    });
    await expectError(response, 401, "invalid_client", "client_secret_basic");
  });

  it("refuses Basic and an assertion in one request with 401 invalid_client and a Basic challenge (RFC 7521 §4.2.1)", async () => {
    const response = await x.post(
      x.issuers.asymmetric,
      { token, ...assertionForm(await x.assertion()) },
      { headers: basic("my-app", "secret") },
    );
    expect(response.headers.get("www-authenticate")).toBe(`Basic realm="${REALM}"`);
    await expectError(response, 401, "invalid_client", "use one method");
  });

  it("refuses a malformed Basic header with 401 and a Basic challenge", async () => {
    const response = await x.post(
      x.issuers.symmetric,
      { token },
      { headers: { Authorization: "Basic !!!" } },
    );
    expect(response.headers.get("www-authenticate")).toBe(`Basic realm="${REALM}"`);
    await expectError(response, 401, "invalid_client", "HTTP Basic");
  });
});
