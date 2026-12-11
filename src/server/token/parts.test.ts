// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { s256, VERIFIER } from "../../../tests/fixtures/authorize";
import { testOrigin } from "../../../tests/fixtures/origin";
import { clientIdSchema } from "../../lib/launch/ids";
import { parseScope, type ScopeSet } from "../../lib/scopes";
import { fixedClock, toNumericDate } from "../clock";
import { plainIssuer } from "../discovery/issuer";
import { answerOptions } from "../http/method-policy";
import { SpentIdStore } from "../spent-ids";
import { SMART_STYLE, smartStyleResponse } from "../style/smart-style";
import {
  authenticateClient,
  type GrantClient,
  readPresentedClient,
  secretsMatch,
} from "./client-auth";
import { accessTokenAudience } from "./issue";
import { verifyPkce } from "./pkce";
import { TOKEN_CROSS_ORIGIN } from "./response";

function scopeSetOf(value: string): ScopeSet {
  const parsed = parseScope(value);
  if (!parsed.ok) throw new Error(parsed.error.description);
  return parsed.value;
}

const basic = (text: string) => `Basic ${Buffer.from(text).toString("base64")}`;

describe("verifyPkce (RFC 7636 §4.6)", () => {
  it("accepts the S256 verifier of the challenge", async () => {
    expect((await verifyPkce(await s256(VERIFIER), VERIFIER)).ok).toBe(true);
  });

  it("accepts no verifier for a code issued without a challenge", async () => {
    expect((await verifyPkce(undefined, undefined)).ok).toBe(true);
  });

  it("refuses a verifier for a code issued without a challenge (RFC 9700 §4.8.2)", async () => {
    expect(await verifyPkce(undefined, VERIFIER)).toMatchObject({
      ok: false,
      error: { error: "invalid_grant" },
    });
  });

  it.each([
    ["42 characters", "a".repeat(42)],
    ["129 characters", "a".repeat(129)],
    ["a character outside unreserved", `${"a".repeat(42)}+`],
  ])("refuses a verifier of %s with invalid_request (RFC 7636 §4.1)", async (_, verifier) => {
    expect(await verifyPkce(await s256(VERIFIER), verifier)).toMatchObject({
      ok: false,
      error: { error: "invalid_request" },
    });
  });
});

describe("readPresentedClient (RFC 6749 §2.3)", () => {
  it("reads a public client from client_id", () => {
    expect(readPresentedClient(new Headers(), { client_id: "app" })).toEqual({
      ok: true,
      value: { method: "none", clientId: "app" },
    });
  });

  it("reads HTTP Basic with form-encoded id and secret (RFC 6749 §2.3.1)", () => {
    const headers = new Headers({ Authorization: basic("my%20app:s+%3A") });
    expect(readPresentedClient(headers, {})).toEqual({
      ok: true,
      value: { method: "client_secret_basic", clientId: "my app", secret: "s :" },
    });
  });

  it.each([
    ["another scheme", "Bearer abc"],
    ["no colon", basic("my-app")],
    ["an empty client id", basic(":secret")],
    ["no base64", "Basic !!!!"],
    ["a bad percent escape", basic("my-app:%zz")],
    ["extra words", `${basic("a:b")} extra`],
  ])("refuses an Authorization header with %s as invalid_client with a challenge", (_, header) => {
    expect(readPresentedClient(new Headers({ Authorization: header }), {})).toMatchObject({
      ok: false,
      error: { error: "invalid_client", basicChallenge: true },
    });
  });

  it("reads client_secret_post and private_key_jwt for the confidential seam", () => {
    expect(
      readPresentedClient(new Headers(), { client_id: "a", client_secret: "s" }),
    ).toMatchObject({ ok: true, value: { method: "client_secret_post" } });
    expect(
      readPresentedClient(new Headers(), {
        client_assertion: "x.y.z",
        client_assertion_type: "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
      }),
    ).toMatchObject({ ok: true, value: { method: "private_key_jwt" } });
  });

  it("refuses client_secret without client_id with invalid_request", () => {
    expect(readPresentedClient(new Headers(), { client_secret: "s" })).toMatchObject({
      ok: false,
      error: { error: "invalid_request" },
    });
  });

  it("refuses an assertion type without an assertion with invalid_client (RFC 7521 §4.2.1)", () => {
    expect(readPresentedClient(new Headers(), { client_assertion_type: "t" })).toMatchObject({
      ok: false,
      error: { error: "invalid_client", basicChallenge: false },
    });
  });

  const basicHeader = new Headers({ Authorization: `Basic ${btoa("a:s")}` });

  it.each<[string, Headers, Record<string, string>, string, boolean]>([
    ["Basic and client_secret", basicHeader, { client_secret: "s" }, "invalid_request", false],
    ["Basic and an assertion", basicHeader, { client_assertion: "x" }, "invalid_client", true],
    [
      "Basic and an assertion type",
      basicHeader,
      { client_assertion_type: "t" },
      "invalid_client",
      true,
    ],
    [
      "client_secret and an assertion",
      new Headers(),
      { client_id: "a", client_secret: "s", client_assertion: "x" },
      "invalid_client",
      false,
    ],
  ])(
    "refuses %s in one request (RFC 6749 §2.3; RFC 7521 §4.2.1)",
    (_, headers, form, error, basic) => {
      expect(readPresentedClient(headers, form)).toMatchObject({
        ok: false,
        error: { error, basicChallenge: basic },
      });
    },
  );
});

describe("authenticateClient", () => {
  const clientId = clientIdSchema.parse("my-app");
  const confidential: GrantClient = {
    clientId,
    registration: {
      mode: "registered",
      clientId,
      redirectUris: ["https://app.example.test/callback"],
      scope: "launch",
      auth: { type: "confidential-asymmetric", jwksUrl: "https://app.example.test/jwks.json" },
    },
  };

  const context = {
    issuer: "https://launch.ferrohealth.eu",
    tokenEndpoint: "https://launch.ferrohealth.eu/auth/token",
    clock: fixedClock(1_797_000_000),
    spent: new SpentIdStore(),
    jwks: { get: async () => ({ ok: false as const, error: "no fetch in this test" }) },
  };

  it("refuses an assertion of an unsupported client_assertion_type with invalid_client (RFC 7523 §2.2)", async () => {
    expect(
      await authenticateClient(
        { method: "private_key_jwt", clientId: "my-app", assertion: "a", assertionType: "t" },
        confidential,
        "required",
        context,
      ),
    ).toMatchObject({ ok: false, error: { error: "invalid_client", basicChallenge: false } });
  });

  it("answers an asymmetric client's HTTP Basic with the Basic challenge (RFC 6749 §5.2)", async () => {
    expect(
      await authenticateClient(
        { method: "client_secret_basic", clientId: "my-app", secret: "s", bodyClientId: undefined },
        confidential,
        "required",
        context,
      ),
    ).toMatchObject({ ok: false, error: { error: "invalid_client", basicChallenge: true } });
  });

  it("refuses an assertion from an open-mode public client", async () => {
    expect(
      await authenticateClient(
        { method: "private_key_jwt", clientId: "my-app", assertion: "a", assertionType: "t" },
        { clientId, registration: { mode: "open" } },
        "required",
        context,
      ),
    ).toMatchObject({ ok: false, error: { error: "invalid_client" } });
  });

  it("tells an open-mode client that sends a secret to register for a confidential client (decision D11)", async () => {
    const outcome = await authenticateClient(
      { method: "client_secret_basic", clientId: "my-app", secret: "s", bodyClientId: undefined },
      { clientId, registration: { mode: "open" } },
      "required",
      context,
    );
    expect(outcome).toMatchObject({
      ok: false,
      error: { error: "invalid_client", basicChallenge: true },
    });
    expect(outcome.ok ? "" : outcome.error.description).toContain("Register the client");
  });
});

describe("SpentIdStore (decision D2)", () => {
  const at = (seconds: number) => toNumericDate(seconds);

  it("spends an id once", () => {
    const store = new SpentIdStore();
    expect(store.spend("code", "a", at(160), at(100))).toBe(true);
    expect(store.spend("code", "a", at(160), at(101))).toBe(false);
    expect(store.isSpent("code", "a", at(159))).toBe(true);
  });

  it("keeps kinds apart", () => {
    const store = new SpentIdStore();
    store.spend("code", "a", at(160), at(100));
    expect(store.isSpent("refresh", "a", at(100))).toBe(false);
  });

  it("drops an entry once its artefact has expired", () => {
    const store = new SpentIdStore();
    store.spend("code", "a", at(160), at(100));
    expect(store.isSpent("code", "a", at(160))).toBe(false);
    expect(store.size(at(160))).toBe(0);
  });
});

describe("the SMART Style document (SMART App Launch 2.2, SMART App Styling)", () => {
  it("serves the style as JSON to any origin", async () => {
    const response = smartStyleResponse();
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(await response.json()).toEqual(SMART_STYLE);
  });

  it("names only the style properties the specification defines", () => {
    const defined = [
      "color_background",
      "color_error",
      "color_highlight",
      "color_modal_backdrop",
      "color_success",
      "color_text",
      "dim_border_radius",
      "dim_font_size",
      "dim_spacing_size",
      "font_family_body",
      "font_family_heading",
    ];
    for (const key of Object.keys(SMART_STYLE)) expect(defined).toContain(key);
  });
});

describe("the token endpoint preflight", () => {
  it("lets an app on another origin POST a form with an Authorization header", () => {
    const response = answerOptions({ declared: ["POST"], crossOrigin: TOKEN_CROSS_ORIGIN });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toBe("POST, OPTIONS");
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "Authorization, Content-Type",
    );
  });
});

describe("accessTokenAudience (RFC 9068 §2.2.3)", () => {
  const issuer = plainIssuer(testOrigin());

  it("leaves the scope claim out when no granted scope has meaning at aud", () => {
    expect(accessTokenAudience(issuer, scopeSetOf("launch/patient offline_access"))).toEqual({
      aud: "https://launch.ferrohealth.eu/openehr/rest/v1",
      scope: undefined,
    });
  });

  it("drops profile without openid, whose claims no audience of the token serves", () => {
    expect(accessTokenAudience(issuer, scopeSetOf("profile user/aql-*.rs")).scope).toBe(
      "user/aql-*.rs",
    );
  });
});

describe("secretsMatch", () => {
  it("matches equal secrets and refuses a different one or one of another length", () => {
    expect(secretsMatch("sandbox-secret", "sandbox-secret")).toBe(true);
    expect(secretsMatch("sandbox-secreT", "sandbox-secret")).toBe(false);
    expect(secretsMatch("sandbox", "sandbox-secret")).toBe(false);
  });
});
