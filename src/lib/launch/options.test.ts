// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  backendLaunchInput,
  EHR_1,
  ehrLaunchInput,
  standaloneLaunchInput,
  testPublicJwks,
} from "../../../tests/fixtures/launch-options";
import { frameShowsBanner, parseLaunchOptions } from "./options";

type Input = Record<string, unknown>;

function accepted(input: Input) {
  const parsed = parseLaunchOptions(input);
  if (!parsed.ok) throw new Error(`expected the options to parse: ${parsed.error.description}`);
  return parsed.value;
}

/** Returns the description of the refusal, failing the test when the options parse. */
function refusal(input: Input): string {
  const parsed = parseLaunchOptions(input);
  if (parsed.ok) throw new Error("expected the options to be refused");
  expect(parsed.error.kind).toBe("invalid-options");
  return parsed.error.description;
}

function withClient(input: Input, client: Input): Input {
  return { ...input, client: { ...(input["client"] as Input), ...client } };
}

describe("parseLaunchOptions: what it accepts", () => {
  it.each([
    ["ehr", ehrLaunchInput],
    ["standalone", standaloneLaunchInput],
    ["backend-service", backendLaunchInput],
  ])("accepts a %s launch unchanged", (_, input) => {
    expect(accepted(input())).toEqual(input());
  });

  it("returns the registered scopes in canonical form", () => {
    const options = accepted(withClient(ehrLaunchInput(), { scope: "launch openid launch" }));
    expect(options.client).toMatchObject({ scope: "launch openid" });
  });

  it("accepts an asymmetric client with an inline JWK Set of public keys", () => {
    const input = withClient(ehrLaunchInput(), {
      auth: { type: "confidential-asymmetric", jwks: testPublicJwks() },
    });
    expect(accepted(input).launchType).toBe("ehr");
  });

  it("ignores unknown members of a registered JWK Set and of its keys (RFC 7517 §4, §5)", () => {
    const jwks = testPublicJwks();
    const key = { ...(jwks.keys[0] ?? {}), "x-vendor-key": "kept" };
    const input = withClient(ehrLaunchInput(), {
      auth: { type: "confidential-asymmetric", jwks: { keys: [key], "x-vendor": { note: 1 } } },
    });
    expect(accepted(input).client).toMatchObject({
      auth: { type: "confidential-asymmetric", jwks: { keys: [key] } },
    });
    expect(JSON.stringify(accepted(input).client)).not.toContain('"x-vendor"');
  });

  it("still requires the keys member of a registered JWK Set (RFC 7517 §5)", () => {
    const input = withClient(ehrLaunchInput(), {
      auth: { type: "confidential-asymmetric", jwks: { "x-vendor": [] } },
    });
    expect(refusal(input)).toContain("keys");
  });

  it.each([
    ["https", "https://app.example.test/callback"],
    ["http on 127.0.0.1 (RFC 8252 §7.3)", "http://127.0.0.1:51004/callback"],
    ["http on [::1] (RFC 8252 §7.3)", "http://[::1]:61023/callback"],
    ["http on localhost", "http://localhost:3000/callback"],
    [
      "a reverse domain name private-use scheme (RFC 8252 §7.1)",
      "com.example.app:/oauth2redirect/example-provider",
    ],
    ["a private-use scheme with digits and a hyphen", "org.example.my-app2:/callback"],
  ])("accepts a registered redirect URI with %s", (_, uri) => {
    const client = accepted(withClient(ehrLaunchInput(), { redirectUris: [uri] })).client;
    expect(client).toMatchObject({ redirectUris: [uri] });
  });

  it("accepts a registered public client", () => {
    const input = withClient(ehrLaunchInput(), { auth: { type: "public" } });
    expect(accepted(input).launchType).toBe("ehr");
  });

  it("accepts optional-for-confidential PKCE for a confidential client (SMART on openEHR, Flow Recommendations)", () => {
    expect(accepted({ ...ehrLaunchInput(), pkce: "optional-for-confidential" }).launchType).toBe(
      "ehr",
    );
  });
});

describe("parseLaunchOptions: refusals of one option", () => {
  it.each<[string, Input]>([
    ["an unknown launch type", { launchType: "patient-portal" }],
    ["an EHR id that is not a UUID", { ehrIds: ["ehr-1"] }],
    ["a repeated EHR id", { ehrIds: [EHR_1, EHR_1] }],
    ["a practitioner id with uppercase letters", { practitionerIds: ["Practitioner-01"] }],
    ["an episode id with a control character", { episodeId: "episodes/\u0007" }],
    ["an episode id over 256 characters", { episodeId: "e".repeat(257) }],
    [
      "a token lifetime over one hour (SMART App Launch 2.2, Obtain access token)",
      { accessTokenLifetime: 3601 },
    ],
    ["a token lifetime of zero", { accessTokenLifetime: 0 }],
    ["a token lifetime that is not whole", { accessTokenLifetime: 1.5 }],
    ["an unknown simulated error", { simulatedError: "auth_invalid_scope" }],
    ["an unknown PKCE mode", { pkce: "plain" }],
    ["an unknown option", { fhirServer: "https://fhir.example.test" }],
  ])("refuses %s", (_, change) => {
    expect(refusal({ ...ehrLaunchInput(), ...change })).toContain(Object.keys(change)[0]);
  });

  it("refuses options without a required flag, never defaulting it", () => {
    const { skipConsent: _, ...input } = ehrLaunchInput();
    expect(refusal(input)).toContain("skipConsent");
  });

  it("names the unknown option and the launch type", () => {
    expect(refusal({ ...ehrLaunchInput(), fhirServer: "x" })).toContain(
      "`fhirServer` is not an option of the ehr launch type",
    );
  });

  it.each<[string, Input]>([
    ["a relative redirect URI (RFC 6749 §3.1.2)", { redirectUris: ["/callback"] }],
    [
      "a redirect URI with a fragment (RFC 6749 §3.1.2)",
      { redirectUris: ["https://app.example.test/cb#x"] },
    ],
    [
      "a redirect URI with surrounding whitespace",
      { redirectUris: [" https://app.example.test/cb"] },
    ],
    ["no redirect URI", { redirectUris: [] }],
    [
      "a repeated redirect URI",
      { redirectUris: ["https://a.example.test/", "https://a.example.test/"] },
    ],
    ["an empty client id", { clientId: "" }],
    ["a client id outside VSCHAR (RFC 6749 Appendix A.1)", { clientId: "myéapp" }],
    ["a malformed allowed scope", { scope: "patient/composition-*.rc" }],
    ["an allowed scope the launcher never grants", { scope: "launch patient/Observation.rs" }],
    ["a system/ scope in an interactive registration", { scope: "launch system/aql-*.rs" }],
    [
      "an empty secret (RFC 6749 Appendix A.2)",
      { auth: { type: "confidential-symmetric", secret: "" } },
    ],
    ["a symmetric client without a secret", { auth: { type: "confidential-symmetric" } }],
    ["a secret on a public client", { auth: { type: "public", secret: "x" } }],
    [
      "an asymmetric client with both a JWKS URL and a JWKS",
      {
        auth: {
          type: "confidential-asymmetric",
          jwksUrl: "https://app.example.test/jwks.json",
          jwks: testPublicJwks(),
        },
      },
    ],
    [
      "an asymmetric client with neither a JWKS URL nor a JWKS",
      { auth: { type: "confidential-asymmetric" } },
    ],
    [
      "a JWKS URL that is not https (SMART App Launch 2.2, client-confidential-asymmetric)",
      { auth: { type: "confidential-asymmetric", jwksUrl: "http://app.example.test/jwks.json" } },
    ],
    [
      "a JWKS with a symmetric key",
      { auth: { type: "confidential-asymmetric", jwks: { keys: [{ kty: "oct", k: "AAAA" }] } } },
    ],
    [
      "a JWKS with an RSA key missing its modulus",
      { auth: { type: "confidential-asymmetric", jwks: { keys: [{ kty: "RSA", e: "AQAB" }] } } },
    ],
    ["an empty JWKS", { auth: { type: "confidential-asymmetric", jwks: { keys: [] } } }],
    [
      "a client assertion audience that is not either, rfc10070 or smart-2.2 (decision T10)",
      {
        auth: {
          type: "confidential-asymmetric",
          jwksUrl: "https://app.example.test/jwks.json",
          assertionAudience: "issuer",
        },
      },
    ],
    [
      "a client assertion audience on a symmetric client",
      { auth: { type: "confidential-symmetric", secret: "s", assertionAudience: "rfc10070" } },
    ],
  ])("refuses %s", (_, client) => {
    expect(refusal(withClient(ehrLaunchInput(), client))).toContain("client");
  });

  it("refuses a JWKS that holds a private key member", () => {
    const jwks = testPublicJwks();
    const key = { ...(jwks.keys[0] ?? {}), d: "private" };
    const input = withClient(ehrLaunchInput(), {
      auth: { type: "confidential-asymmetric", jwks: { keys: [key] } },
    });
    expect(refusal(input)).toContain("private member `d`");
  });

  it.each([
    ["javascript", "javascript:alert(1)"],
    ["javascript in upper case", "JavaScript:alert(1)"],
    ["vbscript", "vbscript:msgbox(1)"],
    ["data", "data:text/html,x"],
    ["blob", "blob:https://app.example.test/0b6c0a3e-6c4e-4a0e-9f3e-1d2b3c4d5e6f"],
    ["file", "file:///tmp/callback.html"],
  ])(
    "refuses a registered redirect URI with the %s scheme, naming it (RFC 9700 §4.1)",
    (_, uri) => {
      const description = refusal(withClient(ehrLaunchInput(), { redirectUris: [uri] }));
      expect(description).toContain(`client.redirectUris.0: \`${uri}\` uses the`);
      expect(description).toContain("which no client controls as a redirect endpoint");
    },
  );

  it("refuses a registered http redirect URI on a host that is not loopback (RFC 8252 §7.3)", () => {
    const uri = "http://app.example.test/callback";
    expect(refusal(withClient(ehrLaunchInput(), { redirectUris: [uri] }))).toContain(
      `\`${uri}\` is http on a host that is not loopback`,
    );
  });

  it.each([
    ["a private-use scheme without a period", "myapp:/callback"],
    ["a websocket scheme", "wss://app.example.test/callback"],
    ["an ftp scheme", "ftp://app.example.test/callback"],
  ])("refuses a registered redirect URI with %s (RFC 8252 §8.4)", (_, uri) => {
    expect(refusal(withClient(ehrLaunchInput(), { redirectUris: [uri] }))).toContain(
      `\`${uri}\` uses the scheme`,
    );
  });

  it("refuses a list of redirect URIs when any one has a refused scheme", () => {
    const redirectUris = ["https://app.example.test/callback", "data:text/html,x"];
    expect(refusal(withClient(ehrLaunchInput(), { redirectUris }))).toContain(
      "client.redirectUris.1:",
    );
  });

  it("names the scope a registration may not hold", () => {
    expect(refusal(withClient(ehrLaunchInput(), { scope: "launch system/aql-*.rs" }))).toContain(
      "scope `system/aql-*.rs` is a system/ scope",
    );
  });

  it("refuses a remote CDR until the descriptor exists, and never a credential (R1)", () => {
    expect(
      refusal({
        ...ehrLaunchInput(),
        cdr: { kind: "remote", baseUrl: "https://cdr.example.test/v1" },
      }),
    ).toContain("cdr");
    expect(
      refusal({ ...ehrLaunchInput(), cdr: { kind: "configured", password: "secret" } }),
    ).toContain("cdr");
  });
});

describe("parseLaunchOptions: refusals of a combination", () => {
  it("refuses optional-for-confidential PKCE for an open client (SMART App Launch 2.2, Considerations for PKCE Support)", () => {
    const input = { ...standaloneLaunchInput(), pkce: "optional-for-confidential" };
    expect(refusal(input)).toContain(
      "pkce: optional-for-confidential needs a registered confidential client",
    );
  });

  it("refuses optional-for-confidential PKCE for a registered public client", () => {
    const input = withClient(
      { ...ehrLaunchInput(), pkce: "optional-for-confidential" },
      { auth: { type: "public" } },
    );
    expect(refusal(input)).toContain("pkce");
  });

  it("refuses an episode without exactly one EHR", () => {
    expect(refusal({ ...ehrLaunchInput(), ehrIds: [] })).toContain("episodeId");
    expect(refusal({ ...standaloneLaunchInput(), episodeId: "episodes/episode-1" })).toContain(
      "episodeId",
    );
  });

  it.each(["ask", "none"])("takes the episode mode %s without an episode", (episodeMode) => {
    const { episodeId: _episode, ...input } = ehrLaunchInput();
    const parsed = parseLaunchOptions({ ...input, episodeMode });
    expect(parsed.ok && parsed.value).toMatchObject({ episodeMode });
  });

  it("refuses an episode mode beside a chosen episode", () => {
    expect(refusal({ ...ehrLaunchInput(), episodeMode: "none" })).toContain(
      "episodeId: an episode is chosen, so episodeMode must be absent",
    );
  });

  it("refuses an episode mode it does not know", () => {
    expect(refusal({ ...standaloneLaunchInput(), episodeMode: "later" })).toContain("episodeMode");
  });

  it("refuses an episode mode in a backend-service launch", () => {
    expect(refusal({ ...backendLaunchInput(), episodeMode: "none" })).toContain(
      "`episodeMode` is not an option of the backend-service launch type",
    );
  });

  it("refuses a practitioner in a patient-facing launch", () => {
    expect(refusal({ ...standaloneLaunchInput(), practitionerIds: ["practitioner-01"] })).toContain(
      "practitionerIds",
    );
  });

  it.each([[[]], [["practitioner-01", "practitioner-02"]]])(
    "refuses skipping sign-in with practitioners %j",
    (practitionerIds) => {
      expect(refusal({ ...ehrLaunchInput(), practitionerIds })).toContain("skipLogin");
    },
  );

  it("refuses skipping a patient's sign-in with two EHRs", () => {
    expect(refusal({ ...standaloneLaunchInput(), skipLogin: true })).toContain("skipLogin");
  });

  it("accepts a hidden frame banner inside the EHR frame and shows the banner otherwise", () => {
    expect(frameShowsBanner(accepted(ehrLaunchInput()))).toBe(true);
    expect(frameShowsBanner(accepted({ ...ehrLaunchInput(), frameBanner: "shown" }))).toBe(true);
    expect(frameShowsBanner(accepted({ ...ehrLaunchInput(), frameBanner: "hidden" }))).toBe(false);
    expect(frameShowsBanner(accepted({ ...ehrLaunchInput(), simulateEhrFrame: false }))).toBe(
      false,
    );
    expect(frameShowsBanner(accepted(standaloneLaunchInput()))).toBe(false);
  });

  it("refuses a frame banner outside the EHR frame", () => {
    expect(
      refusal({ ...ehrLaunchInput(), simulateEhrFrame: false, frameBanner: "hidden" }),
    ).toContain("frameBanner: the frame banner applies only inside the EHR frame");
  });

  it("refuses a frame banner outside an ehr launch", () => {
    expect(refusal({ ...standaloneLaunchInput(), frameBanner: "hidden" })).toContain(
      "`frameBanner` is not an option of the standalone launch type",
    );
  });

  it("refuses the simulated EHR frame outside an ehr launch", () => {
    expect(refusal({ ...standaloneLaunchInput(), simulateEhrFrame: true })).toContain(
      "`simulateEhrFrame` is not an option of the standalone launch type",
    );
  });
});

describe("parseLaunchOptions: backend services", () => {
  it.each<[string, Input]>([
    ["an EHR", { ehrIds: [EHR_1] }],
    ["an episode", { episodeId: "episodes/episode-1" }],
    ["a practitioner", { practitionerIds: ["practitioner-01"] }],
    ["skipped screens", { skipLogin: true }],
    ["a PKCE mode", { pkce: "s256-required" }],
    ["the EHR frame", { simulateEhrFrame: false }],
  ])("refuses %s", (_, change) => {
    expect(refusal({ ...backendLaunchInput(), ...change })).toContain(
      "is not an option of the backend-service launch type",
    );
  });

  it("refuses a token lifetime over 300 seconds (SMART App Launch 2.2, Backend Services)", () => {
    expect(refusal({ ...backendLaunchInput(), accessTokenLifetime: 301 })).toContain(
      "accessTokenLifetime",
    );
  });

  it.each(["authorize-invalid-scope", "token-expired-refresh-token"])(
    "refuses the simulated error %s, which a backend service never meets",
    (simulatedError) => {
      expect(refusal({ ...backendLaunchInput(), simulatedError })).toContain("simulatedError");
    },
  );

  it.each<[string, Input]>([
    ["a symmetric client", { auth: { type: "confidential-symmetric", secret: "x" } }],
    ["a public client", { auth: { type: "public" } }],
    ["redirect URIs", { redirectUris: ["https://app.example.test/cb"] }],
    ["an open client", { mode: "open" }],
    ["a patient/ scope", { scope: "launch patient/aql-*.rs" }],
    ["an identity scope", { scope: "openid system/aql-*.rs" }],
  ])("refuses %s (SMART App Launch 2.2, Backend Services)", (_, client) => {
    expect(refusal(withClient(backendLaunchInput(), client))).toContain("client");
  });
});
