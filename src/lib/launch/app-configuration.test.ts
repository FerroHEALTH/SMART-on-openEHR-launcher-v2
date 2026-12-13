// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { EHR_1, TEST_CLIENT_SECRET } from "../../../tests/fixtures/launch-options";
import {
  type AppConfigurationContent,
  type AppConfigurationKey,
  type AppConfigurationRow,
  appConfigurationRows,
  type EncodedLaunch,
} from "./app-configuration";
import { DEFAULT_LAUNCH_FORM_VALUES, type LaunchFormValues } from "./form-values";

const ORIGIN = "https://launch.example.test";
const SIM = `${ORIGIN}/sim/code`;
const LAUNCH_URL = "https://app.example.test/launch";
const REDIRECT = "https://app.example.test/callback";
const LAUNCH = "eyJsYXVuY2giOnRydWV9";

const EHR_OUTPUT: EncodedLaunch = {
  kind: "ehr",
  iss: ORIGIN,
  discoveryUrl: `${ORIGIN}/.well-known/smart-configuration`,
  tokenUrl: `${ORIGIN}/auth/token`,
  openehrBaseUrl: `${ORIGIN}/openehr/rest/v1`,
  launch: LAUNCH,
};

const simOutput = (kind: "standalone" | "backend-service"): EncodedLaunch => ({
  kind,
  iss: SIM,
  discoveryUrl: `${SIM}/.well-known/smart-configuration`,
  tokenUrl: `${SIM}/auth/token`,
  openehrBaseUrl: `${SIM}/openehr/rest/v1`,
});

const form = (changes: Partial<LaunchFormValues>): LaunchFormValues => ({
  ...DEFAULT_LAUNCH_FORM_VALUES,
  ...changes,
});

const REGISTERED = {
  clientMode: "registered",
  clientId: "my-app",
  redirectUris: REDIRECT,
  scope: "launch openid patient/composition-*.rs",
} as const;

const BACKEND = form({
  launchType: "backend-service",
  clientId: "my-service",
  scope: "system/composition-*.rs",
  jwksUrl: "https://service.example.test/jwks",
});

const keys = (rows: readonly AppConfigurationRow[]) => rows.map((row) => row.key);

function row(rows: readonly AppConfigurationRow[], key: AppConfigurationKey): AppConfigurationRow {
  const found = rows.find((candidate) => candidate.key === key);
  if (found === undefined) throw new Error(`no ${key} row`);
  return found;
}

const content = (rows: readonly AppConfigurationRow[], key: AppConfigurationKey) =>
  row(rows, key).content;

const shown = (text: string): AppConfigurationContent => ({ kind: "value", value: text });

describe("appConfigurationRows: the values each launch needs", () => {
  // The table the block shows, per launch type and client type; each key cites its section in
  // the module (sal app-launch, sal backend-services, sal client-confidential-*, soe master07).
  const table: [string, LaunchFormValues, EncodedLaunch, AppConfigurationKey[]][] = [
    [
      "EHR launch, open client",
      form({ ehrIds: EHR_1, launchUrl: LAUNCH_URL }),
      EHR_OUTPUT,
      [
        "launchUrl",
        "iss",
        "launch",
        "discoveryUrl",
        "openehrBaseUrl",
        "clientId",
        "redirectUri",
        "scope",
        "aud",
        "pkce",
        "clientAuthentication",
      ],
    ],
    [
      "EHR launch, registered symmetric client",
      form({
        ehrIds: EHR_1,
        launchUrl: LAUNCH_URL,
        ...REGISTERED,
        clientType: "confidential-symmetric",
        secret: TEST_CLIENT_SECRET,
      }),
      EHR_OUTPUT,
      [
        "launchUrl",
        "iss",
        "launch",
        "discoveryUrl",
        "openehrBaseUrl",
        "clientId",
        "redirectUri",
        "scope",
        "aud",
        "pkce",
        "clientAuthentication",
      ],
    ],
    [
      "EHR launch, registered asymmetric client",
      form({
        ehrIds: EHR_1,
        launchUrl: LAUNCH_URL,
        ...REGISTERED,
        clientType: "confidential-asymmetric",
        jwksUrl: "https://app.example.test/jwks",
      }),
      EHR_OUTPUT,
      [
        "launchUrl",
        "iss",
        "launch",
        "discoveryUrl",
        "openehrBaseUrl",
        "clientId",
        "redirectUri",
        "scope",
        "aud",
        "pkce",
        "clientAuthentication",
        "assertionAudience",
      ],
    ],
    [
      "patient standalone launch, open client",
      form({ launchType: "standalone", userType: "patient" }),
      simOutput("standalone"),
      [
        "iss",
        "discoveryUrl",
        "openehrBaseUrl",
        "clientId",
        "redirectUri",
        "scope",
        "aud",
        "pkce",
        "clientAuthentication",
      ],
    ],
    [
      "practitioner standalone launch, registered public client",
      form({ launchType: "standalone", ...REGISTERED }),
      simOutput("standalone"),
      [
        "iss",
        "discoveryUrl",
        "openehrBaseUrl",
        "clientId",
        "redirectUri",
        "scope",
        "aud",
        "pkce",
        "clientAuthentication",
      ],
    ],
    [
      "backend service",
      BACKEND,
      simOutput("backend-service"),
      [
        "iss",
        "discoveryUrl",
        "tokenUrl",
        "openehrBaseUrl",
        "clientId",
        "scope",
        "clientAuthentication",
        "assertionAudience",
      ],
    ],
  ];

  it.each(table)("lists exactly the values of a %s", (_name, values, output, expected) => {
    expect(keys(appConfigurationRows(values, output))).toEqual(expected);
  });

  it("gives an EHR launch the launch URL, iss and launch the launcher sends (sal app-launch, Launch App: EHR Launch)", () => {
    const rows = appConfigurationRows(form({ ehrIds: EHR_1, launchUrl: LAUNCH_URL }), EHR_OUTPUT);
    expect(content(rows, "launchUrl")).toEqual(shown(LAUNCH_URL));
    expect(content(rows, "iss")).toEqual(shown(ORIGIN));
    expect(content(rows, "launch")).toEqual(shown(LAUNCH));
    expect(row(rows, "launch").copyable).toBe(true);
  });

  it("asks an EHR launch's open client for the launch scope (soe master07, Embedded iFrame Launch)", () => {
    const rows = appConfigurationRows(form({ ehrIds: EHR_1, launchUrl: LAUNCH_URL }), EHR_OUTPUT);
    const scope = content(rows, "scope");
    expect(scope.kind).toBe("rule");
    expect(scope.kind === "rule" && scope.text).toContain("include launch to receive");
    // sal scopes-and-launch-context: a narrower scope than a listed one is a valid request (S2).
    expect(scope.kind === "rule" && scope.text).toContain("or a narrower one with fewer letters");
    expect(row(rows, "scope").copyable).toBe(false);
  });

  it("gives a standalone launch the /sim/{code} issuer and its discovery URL (sal app-launch, Retrieve .well-known/smart-configuration)", () => {
    const rows = appConfigurationRows(form({ launchType: "standalone" }), simOutput("standalone"));
    expect(content(rows, "iss")).toEqual(shown(SIM));
    expect(content(rows, "discoveryUrl")).toEqual(shown(`${SIM}/.well-known/smart-configuration`));
    const scope = content(rows, "scope");
    expect(scope.kind === "rule" && scope.text).toContain("include launch/patient");
  });

  it.each([
    ["an EHR launch", form({ ehrIds: EHR_1, launchUrl: LAUNCH_URL }), EHR_OUTPUT, ORIGIN],
    ["a standalone launch", form({ launchType: "standalone" }), simOutput("standalone"), SIM],
    ["a backend service", BACKEND, simOutput("backend-service"), SIM],
  ] as const)(
    "gives %s the discovery URL and openEHR API base URL of its own iss (soe Service Discovery, Services)",
    (_name, values, output, iss) => {
      const rows = appConfigurationRows(values, output);
      expect(content(rows, "iss")).toEqual(shown(iss));
      expect(content(rows, "discoveryUrl")).toEqual(
        shown(`${iss}/.well-known/smart-configuration`),
      );
      expect(content(rows, "openehrBaseUrl")).toEqual(shown(`${iss}/openehr/rest/v1`));
      expect(row(rows, "openehrBaseUrl").copyable).toBe(true);
    },
  );

  it("marks the values the encoder computes, which are out of date while the form settles", () => {
    const rows = appConfigurationRows(BACKEND, simOutput("backend-service"));
    expect(rows.filter((candidate) => candidate.encoded).map((candidate) => candidate.key)).toEqual(
      ["iss", "discoveryUrl", "tokenUrl", "openehrBaseUrl", "assertionAudience"],
    );
  });

  it("gives the aud of the authorization request as the openEHR base (sal app-launch, Obtain authorization code; D9)", () => {
    const rows = appConfigurationRows(form({ launchType: "standalone" }), simOutput("standalone"));
    expect(content(rows, "aud")).toEqual(shown(`${SIM}/openehr/rest/v1`));
  });

  it("states the open client's client_id and redirect_uri rules, with nothing to copy (D11)", () => {
    const rows = appConfigurationRows(form({ launchType: "standalone" }), simOutput("standalone"));
    expect(content(rows, "clientId")).toEqual({
      kind: "rule",
      text: "Any value: the launcher takes it as a public client.",
    });
    expect(content(rows, "redirectUri").kind).toBe("rule");
    expect(row(rows, "clientId").copyable).toBe(false);
    expect(content(rows, "clientAuthentication")).toEqual({
      kind: "rule",
      text: "None: a public client sends its client_id and no credential.",
    });
  });

  it("gives a registered client its client_id, redirect_uri and allowed scopes to copy", () => {
    const rows = appConfigurationRows(
      form({ launchType: "standalone", ...REGISTERED }),
      simOutput("standalone"),
    );
    expect(content(rows, "clientId")).toEqual(shown("my-app"));
    expect(content(rows, "redirectUri")).toEqual(shown(REDIRECT));
    expect(content(rows, "scope")).toEqual(shown("launch openid patient/composition-*.rs"));
    expect(row(rows, "scope").copyable).toBe(true);
  });

  it("lists every registered redirect URI and says to send one of them", () => {
    const second = "https://app.example.test/other";
    const rows = appConfigurationRows(
      form({ launchType: "standalone", ...REGISTERED, redirectUris: `${REDIRECT}\n${second}` }),
      simOutput("standalone"),
    );
    expect(content(rows, "redirectUri")).toEqual({ kind: "values", values: [REDIRECT, second] });
    expect(row(rows, "redirectUri").note).toBe("Send one of these, exactly.");
  });

  it("names client_secret_basic for a symmetric client (sal client-confidential-symmetric)", () => {
    const rows = appConfigurationRows(
      form({
        launchType: "standalone",
        ...REGISTERED,
        clientType: "confidential-symmetric",
        secret: TEST_CLIENT_SECRET,
      }),
      simOutput("standalone"),
    );
    const auth = content(rows, "clientAuthentication");
    expect(auth.kind === "rule" && auth.text).toMatch(/^client_secret_basic: /);
  });

  it("states the PKCE rule the launch chose (sal app-launch, Considerations for PKCE Support; D8)", () => {
    const required = appConfigurationRows(form({ launchType: "standalone" }), undefined);
    const pkce = content(required, "pkce");
    expect(pkce.kind === "rule" && pkce.text).toMatch(/^Required: .*S256/);
    const optional = appConfigurationRows(
      form({
        launchType: "standalone",
        ...REGISTERED,
        clientType: "confidential-symmetric",
        secret: TEST_CLIENT_SECRET,
        pkce: "optional-for-confidential",
      }),
      undefined,
    );
    const rule = content(optional, "pkce");
    expect(rule.kind === "rule" && rule.text).toMatch(/^Optional for this confidential client/);
  });

  it("gives a backend service the token URL, client id, scopes and private_key_jwt (sal backend-services)", () => {
    const rows = appConfigurationRows(BACKEND, simOutput("backend-service"));
    expect(content(rows, "iss")).toEqual(shown(SIM));
    expect(content(rows, "tokenUrl")).toEqual(shown(`${SIM}/auth/token`));
    expect(content(rows, "clientId")).toEqual(shown("my-service"));
    expect(content(rows, "scope")).toEqual(shown("system/composition-*.rs"));
    const auth = content(rows, "clientAuthentication");
    expect(auth.kind === "rule" && auth.text).toMatch(/^private_key_jwt: .*RS384 or ES384/);
  });

  it.each([
    ["either", `${SIM}/auth/token`, /issuer is accepted as well/],
    ["smart-2.2", `${SIM}/auth/token`, /SMART App Launch 2\.2/],
    ["rfc10070", SIM, /RFC 10070/],
  ] as const)("gives the client assertion aud of the %s rule (T10)", (audience, expected, note) => {
    const rows = appConfigurationRows(
      { ...BACKEND, assertionAudience: audience },
      simOutput("backend-service"),
    );
    expect(content(rows, "assertionAudience")).toEqual(shown(expected));
    expect(row(rows, "assertionAudience").note).toMatch(note);
  });
});

describe("appConfigurationRows: what is missing", () => {
  it("says the launch URL is missing and that the launch value still comes", () => {
    const rows = appConfigurationRows(form({ ehrIds: EHR_1 }), EHR_OUTPUT);
    expect(content(rows, "launchUrl")).toEqual({
      kind: "missing",
      reason: "Enter your app's launch URL in step 1, Your app.",
    });
    expect(row(rows, "launchUrl").copyable).toBe(false);
    expect(content(rows, "launch")).toEqual(shown(LAUNCH));
  });

  it("asks to fix a launch URL that is not https or loopback http", () => {
    const rows = appConfigurationRows(
      form({ ehrIds: EHR_1, launchUrl: "ftp://app.example.test" }),
      undefined,
    );
    const launchUrl = content(rows, "launchUrl");
    expect(launchUrl.kind === "missing" && launchUrl.reason).toMatch(/^Fix your app's launch URL/);
  });

  it("points at the status line while the form has problems", () => {
    const rows = appConfigurationRows(
      form({ launchType: "standalone", ...REGISTERED, clientId: "" }),
      undefined,
    );
    expect(content(rows, "iss")).toEqual({
      kind: "missing",
      reason: "Fix the problems the status line lists to get the issuer.",
    });
    expect(content(rows, "clientId")).toEqual({
      kind: "missing",
      reason: "Enter the client id in step 1, Your app.",
    });
    expect(row(rows, "iss").copyable).toBe(false);
  });

  it("says a registered value has a problem without showing it", () => {
    const rows = appConfigurationRows(
      form({ launchType: "standalone", ...REGISTERED, scope: "launch patient/composition-*.rx" }),
      undefined,
    );
    expect(content(rows, "scope")).toEqual({
      kind: "missing",
      reason: "Fix the allowed scopes in step 1, Your app: the status line names the problem.",
    });
  });

  it("asks for the redirect URIs and the scopes of a registered client left empty", () => {
    const rows = appConfigurationRows(
      form({ launchType: "standalone", clientMode: "registered", clientId: "my-app" }),
      undefined,
    );
    expect(content(rows, "redirectUri")).toEqual({
      kind: "missing",
      reason: "Enter at least one redirect URI in step 1, Your app.",
    });
    expect(content(rows, "scope")).toEqual({
      kind: "missing",
      reason: "Enter the allowed scopes in step 1, Your app.",
    });
  });

  it("names the encoder's refusal", () => {
    const rows = appConfigurationRows(BACKEND, {
      kind: "refused",
      message: "The launch options are 4000 octets",
    });
    expect(content(rows, "tokenUrl")).toEqual({
      kind: "missing",
      reason: "The launcher could not encode these options: the launch options are 4000 octets.",
    });
  });

  it("says the value is being computed while the encoder has not answered", () => {
    const rows = appConfigurationRows(form({ launchType: "standalone" }), undefined);
    expect(content(rows, "discoveryUrl")).toEqual({
      kind: "missing",
      reason: "The launcher is computing the discovery URL.",
    });
  });

  it("ignores an answer for another launch type while the form settles", () => {
    const rows = appConfigurationRows(form({ launchType: "standalone" }), EHR_OUTPUT);
    expect(content(rows, "iss").kind).toBe("missing");
  });
});
