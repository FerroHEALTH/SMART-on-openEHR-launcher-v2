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
} from "../../../tests/fixtures/introspect";
import { EHR_1, TEST_CLIENT_SECRET } from "../../../tests/fixtures/launch-options";
import { fixedClock } from "../clock";
import { signJwt } from "../jose/jwt";
import { generateSigningKey } from "../keys/signing-key";

let x: IntrospectHarness;

beforeAll(async () => {
  x = await createIntrospectHarness();
});

const INACTIVE = { active: false };

async function introspected(response: Response): Promise<Record<string, unknown>> {
  expect(response.status).toBe(200);
  return response.json();
}

describe("introspecting an active access token (RFC 7662 §2.2; SMART App Launch 2.2, token-introspection)", () => {
  it("returns the token response scope, client, expiry, issuer, subject and launch context", async () => {
    const { body } = await x.grant("public");
    const issuer = x.issuers.public;
    const answer = await introspected(
      await x.post(issuer, { token: body.access_token }, { headers: bearer(body.access_token) }),
    );
    expect(answer).toStrictEqual({
      active: true,
      // NOTE: SMART App Launch 2.2, token-introspection: scope "As included in the original
      // access token response", launch and offline_access included (decision T7).
      scope: body.scope,
      client_id: "my-app",
      exp: T0 + 3600,
      iat: T0,
      iss: issuer.iss,
      sub: "practitioner-01",
      aud: [`${issuer.iss}/openehr/rest/v1`, `${issuer.iss}/auth/userinfo`],
      token_type: "Bearer",
      ehrId: EHR_1,
      need_patient_banner: true,
      smart_style_url: `${AUTH_ORIGIN}/smart-style/v1.json`,
    });
    expect(body.scope).toContain("offline_access");
  });

  it("answers as JSON that is not stored and any origin may read (RFC 7662 §2.2)", async () => {
    const { body } = await x.grant("public");
    const response = await x.post(
      x.issuers.public,
      { token: body.access_token },
      { headers: bearer(body.access_token) },
    );
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
  });

  it("lets one active token authorize the introspection of another of the same issuer", async () => {
    const first = await x.grant("public");
    const second = await x.grant("public");
    const answer = await introspected(
      await x.post(
        x.issuers.public,
        { token: second.body.access_token },
        { headers: bearer(first.body.access_token) },
      ),
    );
    expect(answer["active"]).toBe(true);
  });

  it("ignores token_type_hint and still finds the access token (RFC 7662 §2.1)", async () => {
    const { body } = await x.grant("public");
    const answer = await introspected(
      await x.post(
        x.issuers.public,
        { token: body.access_token, token_type_hint: "refresh_token" },
        { headers: bearer(body.access_token) },
      ),
    );
    expect(answer["active"]).toBe(true);
  });

  it("is active at the last second before exp and inactive at exp (RFC 7519 §4.1.4)", async () => {
    const { body } = await x.grant("symmetric");
    const at = async (time: number) =>
      introspected(
        await x.post(
          x.issuers.symmetric,
          { token: body.access_token },
          { at: time, headers: basic("my-app", TEST_CLIENT_SECRET) },
        ),
      );
    expect((await at(T0 + 3599))["active"]).toBe(true);
    expect(await at(T0 + 3600)).toStrictEqual(INACTIVE);
  });
});

describe("introspecting a refresh token (RFC 7662 §2.1)", () => {
  it("returns the grant's scope, client and the refresh token's expiry, without token_type", async () => {
    const { body } = await x.grant("public");
    const answer = await introspected(
      await x.post(
        x.issuers.public,
        { token: body.refresh_token },
        { headers: bearer(body.access_token) },
      ),
    );
    expect(answer).toMatchObject({
      active: true,
      scope: body.scope,
      client_id: "my-app",
      exp: T0 + 30 * 86_400,
      sub: "practitioner-01",
      ehrId: EHR_1,
    });
    expect(answer).not.toHaveProperty("token_type");
  });

  it("answers a rotated refresh token inactive and its successor active (RFC 9700 §4.14.2)", async () => {
    const { body } = await x.grant("public");
    const rotated = await x.h.postToken(
      x.issuers.public.path,
      { grant_type: "refresh_token", refresh_token: body.refresh_token },
      T0 + 10,
    );
    const next: { access_token: string; refresh_token: string } = await rotated.json();
    const ask = (token: string) =>
      x.post(x.issuers.public, { token }, { at: T0 + 20, headers: bearer(next.access_token) });
    expect(await introspected(await ask(body.refresh_token))).toStrictEqual(INACTIVE);
    expect((await introspected(await ask(next.refresh_token)))["active"]).toBe(true);
  });
});

describe("inactive tokens answer active: false and nothing else (RFC 7662 §2.2)", () => {
  async function inactive(token: string, at = T0): Promise<void> {
    const caller = (await x.grant("public")).body.access_token;
    const response = await x.post(x.issuers.public, { token }, { at, headers: bearer(caller) });
    expect(await introspected(response)).toStrictEqual(INACTIVE);
  }

  it("for a token that is no token the launcher issued", async () => {
    await inactive("not-a-token");
  });

  it("for an access token with an altered payload (RFC 7662 §4)", async () => {
    const { body } = await x.grant("public");
    const [header, payload, signature] = body.access_token.split(".");
    const claims = JSON.parse(Buffer.from(payload ?? "", "base64url").toString("utf8"));
    const altered = Buffer.from(JSON.stringify({ ...claims, sub: "patient-01" })).toString(
      "base64url",
    );
    await inactive(`${header}.${altered}.${signature}`);
  });

  it("for an access token signed by a key the launcher does not hold", async () => {
    const other = { current: await generateSigningKey() };
    const token = await signJwt(
      other,
      { typ: "at+jwt", claims: { iss: x.issuers.public.iss }, lifetimeSeconds: 60 },
      fixedClock(T0),
    );
    await inactive(token);
  });

  it("for an access token of this key and issuer that lacks the claims the launcher issues", async () => {
    const token = await signJwt(
      x.h.signing,
      {
        typ: "at+jwt",
        claims: { iss: x.issuers.public.iss, sub: "practitioner-01", client_id: "my-app" },
        lifetimeSeconds: 60,
      },
      fixedClock(T0),
    );
    await inactive(token);
  });

  it("for an id_token, whose typ is not at+jwt (RFC 8725 §3.11)", async () => {
    const { body } = await x.grant("public");
    expect(body.id_token).toBeDefined();
    await inactive(body.id_token ?? "");
  });

  it("for an access token of another issuer", async () => {
    const { body } = await x.grant("symmetric");
    await inactive(body.access_token);
  });

  it("for the access and refresh tokens of a code presented twice (RFC 6749 §4.1.2)", async () => {
    const { code, body } = await x.grant("public");
    const again = await x.h.postToken(x.issuers.public.path, {
      grant_type: "authorization_code",
      code,
      redirect_uri: REDIRECT_URI,
      code_verifier: VERIFIER,
      client_id: "my-app",
    });
    expect(again.status).toBe(400);
    await inactive(body.access_token);
    await inactive(body.refresh_token);
  });
});

describe("a confidential client authenticates to introspect (RFC 7662 §2.1)", () => {
  it("with client_secret_basic, the method its registration names", async () => {
    const { body } = await x.grant("symmetric");
    const answer = await introspected(
      await x.post(
        x.issuers.symmetric,
        { token: body.access_token },
        { headers: basic("my-app", TEST_CLIENT_SECRET) },
      ),
    );
    expect(answer["active"]).toBe(true);
  });

  it("with a private_key_jwt assertion whose aud is the token endpoint", async () => {
    const { body } = await x.grant("asymmetric");
    const answer = await introspected(
      await x.post(x.issuers.asymmetric, {
        token: body.access_token,
        ...assertionForm(await x.assertion()),
      }),
    );
    expect(answer["active"]).toBe(true);
  });
});

describe("introspecting a backend service token (SMART App Launch 2.2, Backend Services)", () => {
  it("returns the granted system/ scope and the client as sub, without launch context or style", async () => {
    const body = await x.backendGrant();
    const issuer = x.issuers.backend;
    const answer = await introspected(
      await x.post(issuer, {
        token: body.access_token,
        ...assertionForm(await x.assertion({}, "backend")),
      }),
    );
    expect(answer).toStrictEqual({
      active: true,
      scope: body.scope,
      client_id: "bulk-exporter",
      exp: T0 + 300,
      iat: T0,
      iss: issuer.iss,
      sub: "bulk-exporter",
      aud: `${issuer.iss}/openehr/rest/v1`,
      token_type: "Bearer",
    });
  });

  it("lets a backend service token authorize the call as a bearer token", async () => {
    const body = await x.backendGrant();
    const answer = await introspected(
      await x.post(
        x.issuers.backend,
        { token: body.access_token },
        { headers: bearer(body.access_token) },
      ),
    );
    expect(answer["active"]).toBe(true);
  });
});
