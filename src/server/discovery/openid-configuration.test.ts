// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { testOrigin } from "../../../tests/fixtures/origin";
import { ALL_FEATURES, type Feature } from "./features";
import { plainIssuer } from "./issuer";
import { buildOpenIdConfiguration, openIdConfigurationSchema } from "./openid-configuration";
import { buildSmartConfiguration } from "./smart-configuration";

const ISSUER = plainIssuer(testOrigin());
const without = (...features: Feature[]) =>
  new Set([...ALL_FEATURES].filter((feature) => !features.includes(feature)));

describe("buildOpenIdConfiguration", () => {
  it("publishes nothing while the launcher issues no id_token", () => {
    expect(buildOpenIdConfiguration(ISSUER, without("id-token"))).toBeUndefined();
    expect(buildOpenIdConfiguration(ISSUER, without("token"))).toBeUndefined();
    expect(buildOpenIdConfiguration(ISSUER, new Set())).toBeUndefined();
  });

  it("carries the OpenID Provider metadata of the design of record (OIDC Discovery 1.0 §3)", () => {
    const document = buildOpenIdConfiguration(ISSUER, ALL_FEATURES);
    expect(document).toMatchObject({
      issuer: "https://launch.ferrohealth.eu",
      authorization_endpoint: "https://launch.ferrohealth.eu/auth/authorize",
      token_endpoint: "https://launch.ferrohealth.eu/auth/token",
      userinfo_endpoint: "https://launch.ferrohealth.eu/auth/userinfo",
      jwks_uri: "https://launch.ferrohealth.eu/.well-known/jwks.json",
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      claims_supported: [
        "iss",
        "sub",
        "aud",
        "exp",
        "iat",
        "auth_time",
        "nonce",
        "name",
        "given_name",
        "family_name",
      ],
    });
    expect(openIdConfigurationSchema.safeParse(document).success).toBe(true);
  });

  it("agrees with smart-configuration on every shared field (SMART on openEHR, Service Discovery)", () => {
    const smart = buildSmartConfiguration(ISSUER, ALL_FEATURES);
    const openid = buildOpenIdConfiguration(ISSUER, ALL_FEATURES);
    for (const field of [
      "issuer",
      "authorization_endpoint",
      "token_endpoint",
      "introspection_endpoint",
      "userinfo_endpoint",
      "jwks_uri",
      "scopes_supported",
      "response_types_supported",
      "grant_types_supported",
      "token_endpoint_auth_methods_supported",
      "introspection_endpoint_auth_methods_supported",
      "introspection_endpoint_auth_signing_alg_values_supported",
      "code_challenge_methods_supported",
    ] as const) {
      expect(openid?.[field]).toEqual(smart[field]);
    }
  });

  it("lists none as the only client authentication method while only public clients are served (RFC 8414 §2)", () => {
    const document = buildOpenIdConfiguration(
      ISSUER,
      without("client-secret-basic", "private-key-jwt"),
    );
    expect(document?.token_endpoint_auth_methods_supported).toEqual(["none"]);
  });

  it("states the introspection authentication methods of decision I1 (RFC 8414 §2)", () => {
    const document = buildOpenIdConfiguration(ISSUER, ALL_FEATURES);
    expect(document?.introspection_endpoint_auth_methods_supported).toEqual([
      "Bearer",
      "client_secret_basic",
      "private_key_jwt",
    ]);
    expect(document?.introspection_endpoint_auth_signing_alg_values_supported).toEqual([
      "RS384",
      "ES384",
    ]);
  });

  it("omits the introspection authentication methods while introspection is not served", () => {
    const document = buildOpenIdConfiguration(ISSUER, without("introspection"));
    expect(document?.introspection_endpoint).toBeUndefined();
    expect(document?.introspection_endpoint_auth_methods_supported).toBeUndefined();
  });

  it("lists no userinfo_endpoint and no profile claims until UserInfo is served", () => {
    const document = buildOpenIdConfiguration(ISSUER, without("userinfo"));
    expect(document?.userinfo_endpoint).toBeUndefined();
    expect(document?.claims_supported).not.toContain("name");
    expect(document?.scopes_supported).not.toContain("profile");
  });
});

describe("openIdConfigurationSchema refuses", () => {
  const complete = buildOpenIdConfiguration(ISSUER, ALL_FEATURES);

  it.each([
    ["an omitted response_modes_supported, which means query and fragment", undefined],
    ["fragment, which the authorize endpoint refuses", ["query", "fragment"]],
    ["form_post", ["form_post"]],
  ])("%s (OIDC Discovery 1.0 §3, response_modes_supported)", (_, modes) => {
    expect(
      openIdConfigurationSchema.safeParse({ ...complete, response_modes_supported: modes }).success,
    ).toBe(false);
  });

  it("an introspection endpoint without its authentication methods (RFC 8414 §2)", () => {
    expect(
      openIdConfigurationSchema.safeParse({
        ...complete,
        introspection_endpoint_auth_methods_supported: undefined,
      }).success,
    ).toBe(false);
  });

  it("private_key_jwt at introspection without its signing algorithms (RFC 8414 §2)", () => {
    expect(
      openIdConfigurationSchema.safeParse({
        ...complete,
        introspection_endpoint_auth_signing_alg_values_supported: undefined,
      }).success,
    ).toBe(false);
  });

  it("none as an introspection authentication method (decision I1)", () => {
    expect(
      openIdConfigurationSchema.safeParse({
        ...complete,
        introspection_endpoint_auth_methods_supported: ["none"],
      }).success,
    ).toBe(false);
  });

  it("a document without RS256 for the id_token (OIDC Discovery 1.0 §3)", () => {
    expect(
      openIdConfigurationSchema.safeParse({
        ...complete,
        id_token_signing_alg_values_supported: ["ES256"],
      }).success,
    ).toBe(false);
  });

  it("scopes_supported without openid (OIDC Discovery 1.0 §3)", () => {
    expect(
      openIdConfigurationSchema.safeParse({ ...complete, scopes_supported: ["launch"] }).success,
    ).toBe(false);
  });

  it("a document without the REQUIRED subject_types_supported (OIDC Discovery 1.0 §3)", () => {
    expect(
      openIdConfigurationSchema.safeParse({ ...complete, subject_types_supported: undefined })
        .success,
    ).toBe(false);
  });
});
