// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { testOrigin } from "../../../tests/fixtures/origin";
import { ALL_FEATURES, FEATURES, type Feature, IMPLEMENTED_FEATURES } from "./features";
import { plainIssuer, simIssuer } from "./issuer";
import {
  buildSmartConfiguration,
  CAPABILITIES,
  ENDPOINT_FEATURES,
  ENDPOINT_PATHS,
  GRANT_TYPES,
  SCOPES,
  type SmartConfiguration,
  smartConfigurationSchema,
} from "./smart-configuration";

const ISSUER = plainIssuer(testOrigin());
const CODE = "eyJhbGciOiJkaXIifQ..aXY.Y2lwaGVy.dGFn";
const without = (...features: Feature[]) =>
  new Set([...ALL_FEATURES].filter((feature) => !features.includes(feature)));

// The complete document of the design of record (docs/architecture.md §3.2), with the service
// description that names the configured CDR generically.
const COMPLETE: SmartConfiguration = {
  issuer: "https://launch.ferrohealth.eu",
  jwks_uri: "https://launch.ferrohealth.eu/.well-known/jwks.json",
  authorization_endpoint: "https://launch.ferrohealth.eu/auth/authorize",
  token_endpoint: "https://launch.ferrohealth.eu/auth/token",
  introspection_endpoint: "https://launch.ferrohealth.eu/auth/introspect",
  introspection_endpoint_auth_methods_supported: [
    "Bearer",
    "client_secret_basic",
    "private_key_jwt",
  ],
  introspection_endpoint_auth_signing_alg_values_supported: ["RS384", "ES384"],
  userinfo_endpoint: "https://launch.ferrohealth.eu/auth/userinfo",
  grant_types_supported: ["authorization_code", "client_credentials"],
  token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "private_key_jwt"],
  token_endpoint_auth_signing_alg_values_supported: ["RS384", "ES384"],
  response_types_supported: ["code"],
  response_modes_supported: ["query"],
  code_challenge_methods_supported: ["S256"],
  scopes_supported: [
    "openid",
    "profile",
    "launch",
    "launch/patient",
    "launch/episode",
    "offline_access",
    "online_access",
    "patient/composition-*.cruds",
    "patient/aql-*.rs",
    "user/composition-*.cruds",
    "user/template-*.crud",
    "user/aql-*.cruds",
    "system/composition-*.cruds",
    "system/template-*.crud",
    "system/aql-*.cruds",
  ],
  capabilities: [
    "launch-ehr",
    "launch-standalone",
    "authorize-post",
    "client-public",
    "client-confidential-symmetric",
    "client-confidential-asymmetric",
    "sso-openid-connect",
    "context-banner",
    "context-style",
    "context-openehr-ehr",
    "context-openehr-episode",
    "permission-offline",
    "permission-online",
    "permission-patient",
    "permission-user",
    "openehr-permission-v1",
    "launch-base64-json",
  ],
  services: {
    "org.openehr.rest": {
      baseUrl: "https://launch.ferrohealth.eu/openehr/rest/v1",
      description:
        "openEHR ITS-REST API of the configured CDR, behind the launcher's proxy. Tokens are signed with sandbox keys.",
      version: "1.1.0",
      documentation: "https://specifications.openehr.org/releases/ITS-REST/Release-1.1.0",
    },
  },
};

describe("buildSmartConfiguration with every feature", () => {
  it("builds the document of the design of record, field for field", () => {
    expect(buildSmartConfiguration(ISSUER, ALL_FEATURES, { version: "1.1.0" })).toStrictEqual(
      COMPLETE,
    );
  });

  it("leaves version out of org.openehr.rest while the CDR's release is unknown", () => {
    const service = buildSmartConfiguration(ISSUER, ALL_FEATURES).services?.["org.openehr.rest"];
    expect(service).toBeDefined();
    expect(service).not.toHaveProperty("version");
  });

  it("conforms to SMART App Launch 2.2 Conformance and SMART on openEHR Service Discovery", () => {
    expect(smartConfigurationSchema.safeParse(COMPLETE).success).toBe(true);
  });

  it("hangs every URL under a /sim/{code} issuer and names that issuer (OIDC Discovery §4.3)", () => {
    const issuer = simIssuer(testOrigin(), CODE);
    const document = buildSmartConfiguration(issuer, ALL_FEATURES);
    expect(document.issuer).toBe(`https://launch.ferrohealth.eu/sim/${CODE}`);
    const urls = [
      document.jwks_uri,
      document.authorization_endpoint,
      document.token_endpoint,
      document.introspection_endpoint,
      document.userinfo_endpoint,
      document.services?.["org.openehr.rest"].baseUrl,
    ];
    for (const url of urls) {
      expect(url?.startsWith(`${issuer}/`)).toBe(true);
    }
  });

  it("never advertises a FHIR context capability or the FHIR scope syntax (decision D5)", () => {
    const { capabilities } = buildSmartConfiguration(ISSUER, ALL_FEATURES);
    for (const fhir of ["context-ehr-patient", "context-standalone-patient", "permission-v2"]) {
      expect(capabilities).not.toContain(fhir);
    }
  });
});

describe("buildSmartConfiguration with features pending", () => {
  it("advertises only the key set while no other feature is implemented", () => {
    expect(buildSmartConfiguration(ISSUER, new Set())).toStrictEqual({
      jwks_uri: "https://launch.ferrohealth.eu/.well-known/jwks.json",
      capabilities: [],
    });
  });

  it("omits issuer without sso-openid-connect (SMART App Launch 2.2, Conformance, issuer)", () => {
    const document = buildSmartConfiguration(ISSUER, without("id-token"));
    expect(document.issuer).toBeUndefined();
    expect(document.capabilities).not.toContain("sso-openid-connect");
    expect(document.scopes_supported).not.toContain("openid");
  });

  describe("grant_types_supported (SMART App Launch 2.2, Conformance, Metadata)", () => {
    it("lists client_credentials on the client-credentials feature alone, for Backend Services", () => {
      expect(GRANT_TYPES.find((grant) => grant.value === "client_credentials")?.requires).toEqual([
        "client-credentials",
      ]);
      const document = buildSmartConfiguration(ISSUER, new Set<Feature>(["client-credentials"]));
      expect(document.grant_types_supported).toEqual(["client_credentials"]);
    });

    it("drops client_credentials without the client-credentials feature", () => {
      const document = buildSmartConfiguration(ISSUER, without("client-credentials"));
      expect(document.grant_types_supported).toEqual(["authorization_code"]);
    });

    it("lists authorization_code with the token feature, for SMART App Launch", () => {
      const document = buildSmartConfiguration(ISSUER, new Set<Feature>(["token"]));
      expect(document.grant_types_supported).toEqual(["authorization_code"]);
    });
  });

  it.each(Object.keys(FEATURES).filter((key): key is Feature => key in FEATURES))(
    "drops every capability and scope that rests on %s when it is missing",
    (feature) => {
      const document = buildSmartConfiguration(ISSUER, without(feature));
      for (const item of CAPABILITIES.filter((entry) => entry.requires.includes(feature))) {
        expect(document.capabilities).not.toContain(item.value);
      }
      for (const item of SCOPES.filter((entry) => entry.requires.includes(feature))) {
        expect(document.scopes_supported ?? []).not.toContain(item.value);
      }
    },
  );

  it.each(Object.entries(ENDPOINT_FEATURES))(
    "drops %s when a feature it rests on is missing",
    (field, requires) => {
      const document = buildSmartConfiguration(ISSUER, without(...requires));
      expect(Object.keys(document)).not.toContain(field);
    },
  );

  describe("introspection authentication (RFC 8414 §2; decision I1)", () => {
    it("states Bearer and the confidential client methods with the introspection endpoint", () => {
      const document = buildSmartConfiguration(ISSUER, ALL_FEATURES);
      expect(document.introspection_endpoint_auth_methods_supported).toEqual([
        "Bearer",
        "client_secret_basic",
        "private_key_jwt",
      ]);
      expect(document.introspection_endpoint_auth_signing_alg_values_supported).toEqual([
        "RS384",
        "ES384",
      ]);
    });

    it("never lists none, because a client_id alone is refused", () => {
      const document = buildSmartConfiguration(ISSUER, ALL_FEATURES);
      expect(document.introspection_endpoint_auth_methods_supported).not.toContain("none");
    });

    it("lists Bearer alone and no algorithms while only public clients are served", () => {
      const document = buildSmartConfiguration(
        ISSUER,
        without("client-secret-basic", "private-key-jwt"),
      );
      expect(document.introspection_endpoint_auth_methods_supported).toEqual(["Bearer"]);
      expect(document.introspection_endpoint_auth_signing_alg_values_supported).toBeUndefined();
    });

    it("drops the methods and algorithms with the introspection endpoint", () => {
      const document = buildSmartConfiguration(ISSUER, without("introspection"));
      expect(document.introspection_endpoint).toBeUndefined();
      expect(document.introspection_endpoint_auth_methods_supported).toBeUndefined();
      expect(document.introspection_endpoint_auth_signing_alg_values_supported).toBeUndefined();
    });
  });

  it("drops the openEHR service until the proxy is served", () => {
    expect(buildSmartConfiguration(ISSUER, without("openehr-proxy")).services).toBeUndefined();
  });

  it("drops PKCE and the response type until authorize and token are served", () => {
    const document = buildSmartConfiguration(ISSUER, without("token"));
    expect(document.code_challenge_methods_supported).toBeUndefined();
    expect(document.response_types_supported).toEqual(["code"]);
  });

  it("states the query response mode only while authorize is served (RFC 8414 §2)", () => {
    expect(buildSmartConfiguration(ISSUER, without("token")).response_modes_supported).toEqual([
      "query",
    ]);
    expect(
      buildSmartConfiguration(ISSUER, without("authorize")).response_modes_supported,
    ).toBeUndefined();
  });
});

describe("the served document", () => {
  const live = buildSmartConfiguration(ISSUER, IMPLEMENTED_FEATURES);
  const pending = [...ALL_FEATURES].filter((feature) => !IMPLEMENTED_FEATURES.has(feature));
  const required = new Set([
    "token_endpoint",
    "grant_types_supported",
    "code_challenge_methods_supported",
    "services",
  ]);

  it("advertises the UserInfo endpoint and profile together (OIDC Discovery §3; S7)", () => {
    expect(live.userinfo_endpoint).toBe("https://launch.ferrohealth.eu/auth/userinfo");
    expect(live.scopes_supported).toContain("profile");
  });

  it("advertises launch-base64-json (SMART on openEHR, Experimental Features)", () => {
    expect(live.capabilities).toContain("launch-base64-json");
  });

  it("advertises the confidential clients with their methods and algorithms (SMART App Launch 2.2, client-confidential-asymmetric)", () => {
    expect(live.capabilities).toEqual(
      expect.arrayContaining([
        "client-public",
        "client-confidential-symmetric",
        "client-confidential-asymmetric",
      ]),
    );
    expect(live.token_endpoint_auth_methods_supported).toEqual([
      "none",
      "client_secret_basic",
      "private_key_jwt",
    ]);
    expect(live.token_endpoint_auth_signing_alg_values_supported).toEqual(["RS384", "ES384"]);
  });

  it("fails the schema only for REQUIRED fields whose features are still pending", () => {
    const result = smartConfigurationSchema.safeParse(live);
    if (pending.length === 0) {
      expect(result.success).toBe(true);
      return;
    }
    const failing = result.success ? [] : result.error.issues.map((issue) => String(issue.path[0]));
    for (const field of failing) {
      expect(required.has(field)).toBe(true);
    }
  });

  it("lists, for each implemented endpoint, a route under the plain and the /sim/{code} issuer", async () => {
    const tree = await readFile(new URL("../../routeTree.gen.ts", import.meta.url), "utf8");
    const paths: string[] = [ENDPOINT_PATHS.jwks_uri];
    for (const [field, path] of Object.entries(ENDPOINT_PATHS)) {
      if (field !== "jwks_uri" && field in live) {
        paths.push(path);
      }
    }
    for (const path of ["/.well-known/smart-configuration", ...paths]) {
      expect(tree).toContain(`'${path}':`);
      expect(tree).toContain(`'/sim/$code${path}':`);
    }
  });
});

describe("smartConfigurationSchema refuses", () => {
  const refused = (change: Record<string, unknown>) =>
    smartConfigurationSchema.safeParse({ ...COMPLETE, ...change }).success;

  it("a FHIR context capability (decision D5)", () => {
    expect(refused({ capabilities: [...COMPLETE.capabilities, "context-ehr-patient"] })).toBe(
      false,
    );
  });

  it("the plain PKCE method (SMART App Launch 2.2, Conformance)", () => {
    expect(refused({ code_challenge_methods_supported: ["S256", "plain"] })).toBe(false);
  });

  it("a FHIR resource scope the launcher does not grant", () => {
    expect(refused({ scopes_supported: ["openid", "patient/*.rs"] })).toBe(false);
  });

  it("client_secret_post, which the launcher does not offer", () => {
    expect(refused({ token_endpoint_auth_methods_supported: ["client_secret_post"] })).toBe(false);
  });

  it("an introspection endpoint without its authentication methods (RFC 8414 §2)", () => {
    const { introspection_endpoint_auth_methods_supported: _methods, ...rest } = COMPLETE;
    expect(smartConfigurationSchema.safeParse(rest).success).toBe(false);
  });

  it("introspection authentication methods without the introspection endpoint", () => {
    const { introspection_endpoint: _endpoint, ...rest } = COMPLETE;
    expect(smartConfigurationSchema.safeParse(rest).success).toBe(false);
  });

  it("private_key_jwt at introspection without its signing algorithms (RFC 8414 §2)", () => {
    const { introspection_endpoint_auth_signing_alg_values_supported: _algs, ...rest } = COMPLETE;
    expect(smartConfigurationSchema.safeParse(rest).success).toBe(false);
  });

  it("introspection signing algorithms without private_key_jwt", () => {
    expect(
      refused({ introspection_endpoint_auth_methods_supported: ["Bearer", "client_secret_basic"] }),
    ).toBe(false);
  });

  it.each([
    ["none, which decision I1 refuses", "none"],
    ["client_secret_post, which the launcher does not offer", "client_secret_post"],
    ["DPoP, which the launcher does not accept", "DPoP"],
  ])("an introspection authentication method %s", (_, method) => {
    expect(
      refused({
        introspection_endpoint_auth_methods_supported: ["Bearer", "private_key_jwt", method],
      }),
    ).toBe(false);
  });

  it("a field the launcher does not publish", () => {
    expect(refused({ registration_endpoint: "https://launch.ferrohealth.eu/auth/register" })).toBe(
      false,
    );
  });

  it("a relative endpoint URL (SMART App Launch 2.2, Conformance: absolute URLs)", () => {
    expect(refused({ token_endpoint: "/auth/token" })).toBe(false);
  });

  it.each([
    "token_endpoint",
    "grant_types_supported",
    "code_challenge_methods_supported",
    "capabilities",
    "services",
  ])("a document without the REQUIRED %s", (field) => {
    const { [field as keyof SmartConfiguration]: _dropped, ...rest } = COMPLETE;
    expect(smartConfigurationSchema.safeParse(rest).success).toBe(false);
  });

  it("an issuer without sso-openid-connect", () => {
    const capabilities = COMPLETE.capabilities.filter((c) => c !== "sso-openid-connect");
    expect(refused({ capabilities })).toBe(false);
  });

  it("sso-openid-connect without an issuer or a jwks_uri", () => {
    expect(refused({ issuer: undefined })).toBe(false);
    expect(refused({ jwks_uri: undefined })).toBe(false);
  });

  it.each([
    ["an omitted response_modes_supported, which means query and fragment", undefined],
    ["the fragment mode", ["query", "fragment"]],
    ["the form_post mode", ["form_post"]],
  ])("an authorization_endpoint with %s (RFC 8414 §2, response_modes_supported)", (_, modes) => {
    expect(refused({ response_modes_supported: modes })).toBe(false);
  });

  it("a launch capability without an authorization_endpoint", () => {
    expect(refused({ authorization_endpoint: undefined })).toBe(false);
  });

  it("a services map without org.openehr.rest (SMART on openEHR, Service Discovery, Services)", () => {
    expect(
      refused({ services: { "org.fhir.rest": { baseUrl: "https://launch.ferrohealth.eu/fhir" } } }),
    ).toBe(false);
  });
});
