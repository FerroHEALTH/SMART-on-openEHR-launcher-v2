// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  EHR_1,
  EHR_2,
  EPISODE_1,
  TEST_CLIENT_SECRET,
} from "../../../tests/fixtures/launch-options";
import type { Result } from "../result";
import {
  appLaunchUrl,
  isSafeAppUrl,
  type LaunchFormIssue,
  type LaunchRequest,
  launchRequestSchema,
  splitList,
  toLaunchRequest,
} from "./form-request";
import {
  DEFAULT_LAUNCH_FORM_VALUES,
  formValuesOf,
  type LaunchFormValues,
  launchSearchSchema,
  searchOf,
} from "./form-values";

const LAUNCH_URL = "https://app.example.test/launch";

const form = (changes: Partial<LaunchFormValues>): LaunchFormValues => ({
  ...DEFAULT_LAUNCH_FORM_VALUES,
  ...changes,
});

const ehrForm = (changes: Partial<LaunchFormValues> = {}) =>
  form({ ehrIds: EHR_1, launchUrl: LAUNCH_URL, ...changes });

const standaloneForm = (changes: Partial<LaunchFormValues> = {}) =>
  form({ launchType: "standalone", ...changes });

const registered = (changes: Partial<LaunchFormValues> = {}) =>
  standaloneForm({
    clientMode: "registered",
    clientId: "my-app",
    redirectUris: "https://app.example.test/callback",
    scope: "launch/patient openid patient/composition-*.rs",
    ...changes,
  });

function value(result: Result<LaunchRequest, readonly LaunchFormIssue[]>): LaunchRequest {
  if (!result.ok) throw new Error(`expected a request, got ${JSON.stringify(result.error)}`);
  return result.value;
}

function issues(values: LaunchFormValues): readonly LaunchFormIssue[] {
  const result = toLaunchRequest(values);
  if (result.ok) throw new Error("expected the form to be refused");
  return result.error;
}

function messagesOf(values: LaunchFormValues, field: LaunchFormIssue["field"]): string[] {
  return issues(values)
    .filter((issue) => issue.field === field)
    .map((issue) => issue.message);
}

describe("toLaunchRequest for an EHR launch", () => {
  it("asks for an EHR id, and no launch URL, on an empty form", () => {
    const fields = issues(DEFAULT_LAUNCH_FORM_VALUES).map((issue) => issue.field);
    expect(fields).toEqual(["ehrIds"]);
  });

  it("leaves the launch URL out of the request when it is empty, for the sample app", () => {
    const request = value(toLaunchRequest(ehrForm({ launchUrl: "  " })));
    expect(request.launchUrl).toBeUndefined();
  });

  it("builds the options, the context and the launch URL", () => {
    const request = value(toLaunchRequest(ehrForm({ episodeId: EPISODE_1 })));
    expect(request.options).toMatchObject({
      launchType: "ehr",
      client: { mode: "open" },
      ehrIds: [EHR_1],
      episodeId: EPISODE_1,
      simulateEhrFrame: false,
    });
    expect(request.context).toEqual({ ehrId: EHR_1, episodeId: EPISODE_1 });
    expect(request.launchUrl).toBe(LAUNCH_URL);
  });

  it("seals a hidden frame banner only for a launch in the EHR frame", () => {
    const framed = value(
      toLaunchRequest(ehrForm({ simulateEhrFrame: true, showFrameBanner: false })),
    );
    expect(framed.options).toMatchObject({ simulateEhrFrame: true, frameBanner: "hidden" });
    const shown = value(toLaunchRequest(ehrForm({ simulateEhrFrame: true })));
    expect(shown.options).not.toHaveProperty("frameBanner");
    const direct = value(toLaunchRequest(ehrForm({ showFrameBanner: false })));
    expect(direct.options).not.toHaveProperty("frameBanner");
  });

  it("refuses two EHR ids, since the launch opens with one", () => {
    expect(messagesOf(ehrForm({ ehrIds: `${EHR_1}, ${EHR_2}` }), "ehrIds")).toEqual([
      "An EHR launch opens with one EHR: pick exactly one EHR with Browse EHRs",
    ]);
  });

  it("names the EHR id that is not a UUID", () => {
    expect(messagesOf(ehrForm({ ehrIds: "not-a-uuid" }), "ehrIds")).toEqual([
      "EHR id 1 must be an EHR id in the 8-4-4-4-12 hex form of a UUID",
    ]);
  });

  it.each([
    "javascript:alert(1)",
    "data:text/html,hi",
    "http://app.example.test/launch",
    "app/launch",
  ])("refuses the launch URL %s, which is not https or loopback http", (launchUrl) => {
    expect(messagesOf(ehrForm({ launchUrl }), "launchUrl")).toEqual([
      "The app's launch URL must be an absolute https URL, or http on localhost, 127.0.0.1 or [::1]",
    ]);
  });

  it("accepts a launch URL on a loopback http host", () => {
    expect(toLaunchRequest(ehrForm({ launchUrl: "http://localhost:5173/launch" })).ok).toBe(true);
  });
});

describe("toLaunchRequest for the client", () => {
  it("accepts an open standalone client with every default", () => {
    expect(value(toLaunchRequest(standaloneForm())).options).toMatchObject({
      launchType: "standalone",
      client: { mode: "open" },
      ehrIds: [],
    });
  });

  it("canonicalises the allowed scopes of a registered public client", () => {
    const request = value(toLaunchRequest(registered()));
    expect(request.options.client).toEqual({
      mode: "registered",
      clientId: "my-app",
      redirectUris: ["https://app.example.test/callback"],
      scope: "launch/patient openid patient/composition-*.rs",
      auth: { type: "public" },
    });
  });

  it("asks for each empty registration field by name", () => {
    const values = registered({ clientId: "", redirectUris: "", scope: "" });
    expect(issues(values)).toEqual([
      { field: "clientId", message: "Enter the client id your app sends as client_id" },
      { field: "redirectUris", message: "Enter at least one redirect URI, one per line" },
      {
        field: "scope",
        message: "Enter the scopes this client may be granted, separated by spaces",
      },
    ]);
  });

  it("names the scope token that breaks the grammar", () => {
    const [message] = messagesOf(registered({ scope: "launch patient/composition-*.rx" }), "scope");
    expect(message).toMatch(/^The allowed scopes: .*patient\/composition-\*\.rx/);
  });

  it("refuses a system/ scope in an interactive registration (SMART App Launch 2.2, Backend Services)", () => {
    expect(messagesOf(registered({ scope: "system/composition-*.rs" }), "scope")).toEqual([
      "The allowed scopes: scope `system/composition-*.rs` is a system/ scope, which only a backend-service launch registers",
    ]);
  });

  it("names the redirect URI with a fragment (RFC 6749 §3.1.2)", () => {
    expect(
      messagesOf(
        registered({ redirectUris: "https://a.example.test/cb\nhttps://b.example.test/cb#x" }),
        "redirectUris",
      ),
    ).toEqual(["Redirect URI 2 must not include a fragment component (RFC 6749 section 3.1.2)"]);
  });

  it("asks for the secret of a symmetric client", () => {
    expect(messagesOf(registered({ clientType: "confidential-symmetric" }), "secret")).toEqual([
      "Enter the client secret your app sends",
    ]);
    expect(
      messagesOf(registered({ clientType: "confidential-symmetric", secret: "é" }), "secret"),
    ).toEqual([
      "The client secret must be 1 or more characters in %x20-7E (RFC 6749 Appendix A.2)",
    ]);
    const request = value(
      toLaunchRequest(
        registered({ clientType: "confidential-symmetric", secret: TEST_CLIENT_SECRET }),
      ),
    );
    expect(request.options.client).toMatchObject({ auth: { secret: TEST_CLIENT_SECRET } });
  });

  it("asks an asymmetric client for exactly one of a JWKS URL and a JWKS", () => {
    const asymmetric = registered({ clientType: "confidential-asymmetric" });
    const expected = ["Fill in either the JWKS URL or the JWKS, not both and not neither"];
    expect(messagesOf(asymmetric, "jwksUrl")).toEqual(expected);
    expect(
      messagesOf(
        { ...asymmetric, jwksUrl: "https://app.example.test/jwks", jwks: '{"keys":[]}' },
        "jwksUrl",
      ),
    ).toEqual(expected);
  });

  it.each(["rfc10070", "smart-2.2"] as const)(
    "carries the client assertion audience %s of an asymmetric client (decision T10)",
    (assertionAudience) => {
      const request = value(
        toLaunchRequest(
          registered({
            clientType: "confidential-asymmetric",
            jwksUrl: "https://app.example.test/jwks",
            assertionAudience,
          }),
        ),
      );
      expect(request.options.client).toMatchObject({ auth: { assertionAudience } });
    },
  );

  it("leaves the default client assertion audience, either, out of the options", () => {
    const request = value(
      toLaunchRequest(
        registered({
          clientType: "confidential-asymmetric",
          jwksUrl: "https://app.example.test/jwks",
        }),
      ),
    );
    expect(request.options.client).toEqual(
      expect.objectContaining({
        auth: { type: "confidential-asymmetric", jwksUrl: "https://app.example.test/jwks" },
      }),
    );
  });

  it("gives a symmetric client no client assertion audience", () => {
    const request = value(
      toLaunchRequest(
        registered({
          clientType: "confidential-symmetric",
          secret: TEST_CLIENT_SECRET,
          assertionAudience: "rfc10070",
        }),
      ),
    );
    expect(request.options.client).toEqual(
      expect.objectContaining({
        auth: { type: "confidential-symmetric", secret: TEST_CLIENT_SECRET },
      }),
    );
  });

  it("refuses a JWKS that is not JSON", () => {
    const values = registered({ clientType: "confidential-asymmetric", jwks: "{keys:" });
    expect(messagesOf(values, "jwks")).toEqual([
      "The JWKS is not valid JSON: paste the key set as a JSON object with a keys array",
    ]);
  });

  it("refuses a JWKS that repeats a member (RFC 8259 §4)", () => {
    const values = registered({
      clientType: "confidential-asymmetric",
      jwks: '{"keys":[],"keys":[]}',
    });
    expect(messagesOf(values, "jwks")).toEqual([
      "The JWKS repeats the member `keys`; remove the copy",
    ]);
  });

  it("names the key of a JWKS that holds a private member", () => {
    const jwks = JSON.stringify({ keys: [{ kty: "EC", crv: "P-384", x: "a", y: "b", d: "c" }] });
    const values = registered({ clientType: "confidential-asymmetric", jwks });
    expect(messagesOf(values, "jwks")).toEqual([
      "Key 1 of the JWKS holds the private member `d`: register public keys only (SMART App Launch 2.2, client-confidential-asymmetric)",
    ]);
  });

  it("lets PKCE be optional only for a registered confidential client (SMART App Launch 2.2, PKCE)", () => {
    expect(messagesOf(standaloneForm({ pkce: "optional-for-confidential" }), "pkce")).toHaveLength(
      1,
    );
    const confidential = registered({
      clientType: "confidential-symmetric",
      secret: TEST_CLIENT_SECRET,
      pkce: "optional-for-confidential",
    });
    expect(toLaunchRequest(confidential).ok).toBe(true);
  });
});

describe("toLaunchRequest for the context and the options", () => {
  it("refuses an episode with two EHRs and says how to fix it", () => {
    const values = standaloneForm({ ehrIds: `${EHR_1} ${EHR_2}`, episodeId: EPISODE_1 });
    expect(issues(values)).toEqual([
      {
        field: "episodeId",
        message:
          "An episode belongs to one EHR: pick exactly one EHR, or choose No episode or Ask during the launch",
      },
    ]);
  });

  it("carries No episode as episodeMode none, and Ask during the launch as no episode mode", () => {
    const none = value(toLaunchRequest(standaloneForm({ episodeMode: "none" })));
    const ask = value(toLaunchRequest(standaloneForm({ episodeMode: "ask" })));
    expect(none.options).toMatchObject({ episodeMode: "none" });
    expect(ask.options).not.toHaveProperty("episodeMode");
    expect(ask.options).not.toHaveProperty("episodeId");
  });

  it("drops the episode mode of an EHR launch with an episode, which needs none", () => {
    const request = value(toLaunchRequest(ehrForm({ episodeId: EPISODE_1 })));
    expect(request.options).not.toHaveProperty("episodeMode");
    expect(request.context).toEqual({ ehrId: EHR_1, episodeId: EPISODE_1 });
  });

  it("refuses an episode together with No episode, and says which to keep", () => {
    expect(messagesOf(ehrForm({ episodeId: EPISODE_1, episodeMode: "none" }), "episodeId")).toEqual(
      ["Choose either an episode or No episode, not both"],
    );
  });

  it("gives an EHR launch with No episode a context without an episode", () => {
    const request = value(toLaunchRequest(ehrForm({ episodeMode: "none" })));
    expect(request.options).toMatchObject({ episodeMode: "none" });
    expect(request.context).toEqual({ ehrId: EHR_1 });
  });

  it("refuses to skip sign-in without exactly one practitioner", () => {
    expect(messagesOf(standaloneForm({ skipLogin: true }), "skipLogin")).toEqual([
      "Skipping sign-in needs exactly one practitioner id: the launcher signs that practitioner in",
    ]);
    expect(
      toLaunchRequest(standaloneForm({ skipLogin: true, practitionerIds: "practitioner-01" })).ok,
    ).toBe(true);
  });

  it("names no practitioner for a patient launch, whatever the hidden field holds", () => {
    const request = value(
      toLaunchRequest(
        standaloneForm({ userType: "patient", ehrIds: EHR_1, practitionerIds: "practitioner-01" }),
      ),
    );
    expect(request.options).toMatchObject({ userType: "patient", practitionerIds: [] });
  });

  it("refuses an access token lifetime that is not a whole number", () => {
    expect(
      messagesOf(standaloneForm({ accessTokenLifetime: "1.5" }), "accessTokenLifetime"),
    ).toEqual([
      "Enter the access token lifetime as a whole number of seconds, or leave it empty for the default",
    ]);
  });

  it("refuses an access token lifetime over one hour (SMART App Launch 2.2, Obtain access token)", () => {
    expect(
      messagesOf(standaloneForm({ accessTokenLifetime: "3601" }), "accessTokenLifetime"),
    ).toEqual(["The access token lifetime must be at most 3600 seconds"]);
  });

  it("carries the simulated error", () => {
    const request = value(
      toLaunchRequest(standaloneForm({ simulatedError: "authorize-invalid-scope" })),
    );
    expect(request.options.simulatedError).toBe("authorize-invalid-scope");
  });
});

describe("toLaunchRequest for a backend service", () => {
  const backend = (changes: Partial<LaunchFormValues> = {}) =>
    form({
      launchType: "backend-service",
      clientId: "my-service",
      scope: "system/composition-*.rs",
      jwksUrl: "https://service.example.test/jwks",
      ...changes,
    });

  it("registers an asymmetric client with no redirect URI", () => {
    expect(value(toLaunchRequest(backend())).options).toEqual({
      launchType: "backend-service",
      cdr: { kind: "configured" },
      client: {
        mode: "registered",
        clientId: "my-service",
        scope: "system/composition-*.rs",
        auth: { type: "confidential-asymmetric", jwksUrl: "https://service.example.test/jwks" },
      },
    });
  });

  it("carries the client assertion audience of a backend service (decision T10)", () => {
    expect(
      value(toLaunchRequest(backend({ assertionAudience: "rfc10070" }))).options,
    ).toMatchObject({
      client: { auth: { type: "confidential-asymmetric", assertionAudience: "rfc10070" } },
    });
  });

  it("refuses an error of the authorize step, which a backend service never reaches", () => {
    expect(
      messagesOf(backend({ simulatedError: "authorize-invalid-client" }), "simulatedError"),
    ).toEqual([
      "A backend service has no authorize step and no refresh token: choose an error of the token step or the proxy",
    ]);
  });

  it("refuses a lifetime over 300 seconds (SMART App Launch 2.2, Backend Services)", () => {
    expect(messagesOf(backend({ accessTokenLifetime: "301" }), "accessTokenLifetime")).toEqual([
      "The access token lifetime must be at most 300 seconds",
    ]);
  });
});

describe("launchRequestSchema", () => {
  it("files each problem under the path of its field", () => {
    const parsed = launchRequestSchema.safeParse({
      ...DEFAULT_LAUNCH_FORM_VALUES,
      launchUrl: "javascript:alert(1)",
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([["ehrIds"], ["launchUrl"]]);
  });

  it("returns the launch request for valid values", () => {
    const parsed = launchRequestSchema.safeParse(ehrForm());
    expect(parsed.data?.context).toEqual({ ehrId: EHR_1 });
  });
});

describe("launchSearchSchema", () => {
  it("fills every missing search param with its default", () => {
    expect(formValuesOf(launchSearchSchema.parse({}))).toEqual(DEFAULT_LAUNCH_FORM_VALUES);
  });

  it("never reads or writes the client secret as a search param", () => {
    expect(launchSearchSchema.parse({ secret: "s3cret" })).not.toHaveProperty("secret");
    expect(searchOf({ ...DEFAULT_LAUNCH_FORM_VALUES, secret: "s3cret" })).not.toHaveProperty(
      "secret",
    );
  });

  it("never reads or writes the CDR descriptor as a search param, so a shared link cannot spend a check (B1)", () => {
    const parsed = launchSearchSchema.parse({ cdrDescriptor: "a.b.c.d.e", cdrUrl: "https://x" });
    expect(parsed).not.toHaveProperty("cdrDescriptor");
    expect(formValuesOf(parsed).cdrDescriptor).toBe("");
    expect(
      searchOf({ ...DEFAULT_LAUNCH_FORM_VALUES, cdrDescriptor: "a.b.c.d.e" }),
    ).not.toHaveProperty("cdrDescriptor");
  });

  it("reads the client assertion audience, and replaces an unknown one with either", () => {
    expect(launchSearchSchema.parse({ assertionAudience: "smart-2.2" }).assertionAudience).toBe(
      "smart-2.2",
    );
    expect(launchSearchSchema.parse({ assertionAudience: "issuer" }).assertionAudience).toBe(
      "either",
    );
  });

  it("replaces an unparsable search param with its default and keeps the rest", () => {
    expect(
      launchSearchSchema.parse({ launchType: "implicit", skipLogin: "yes", ehrIds: EHR_1 }),
    ).toEqual(searchOf({ ...DEFAULT_LAUNCH_FORM_VALUES, ehrIds: EHR_1 }));
  });
});

describe("launchSearchSchema for values the router parsed as JSON", () => {
  it("reads a number and a flag in a text param as text", () => {
    expect(launchSearchSchema.parse({ accessTokenLifetime: 600, clientId: true })).toMatchObject({
      accessTokenLifetime: "600",
      clientId: "true",
    });
  });

  it("reads the episode mode, and falls back to ask for a value it does not know", () => {
    expect(launchSearchSchema.parse({ episodeMode: "none" }).episodeMode).toBe("none");
    expect(launchSearchSchema.parse({ episodeMode: "later" }).episodeMode).toBe("ask");
  });

  it("never re-serialises a parsed object, which would hide a repeated member", () => {
    expect(launchSearchSchema.parse({ jwks: { keys: [] } }).jwks).toBe("");
  });
});

describe("the helpers", () => {
  it("splits a list on commas, spaces and line breaks", () => {
    expect(splitList(" a, b\nc  ,,d ")).toEqual(["a", "b", "c", "d"]);
    expect(splitList("")).toEqual([]);
  });

  it("accepts https and loopback http URLs only", () => {
    expect(isSafeAppUrl("https://app.example.test")).toBe(true);
    expect(isSafeAppUrl("http://127.0.0.1:8080/")).toBe(true);
    expect(isSafeAppUrl("http://[::1]/")).toBe(true);
    expect(isSafeAppUrl("http://example.test/")).toBe(false);
    expect(isSafeAppUrl("javascript:void(0)")).toBe(false);
  });

  it("adds iss and launch to the app's launch URL and keeps its own query (SMART App Launch 2.2, EHR Launch)", () => {
    const url = new URL(
      appLaunchUrl("https://app.example.test/launch?tenant=a", "https://iss.test", "v+1"),
    );
    expect(url.searchParams.get("tenant")).toBe("a");
    expect(url.searchParams.get("iss")).toBe("https://iss.test");
    expect(url.searchParams.get("launch")).toBe("v+1");
  });
});
