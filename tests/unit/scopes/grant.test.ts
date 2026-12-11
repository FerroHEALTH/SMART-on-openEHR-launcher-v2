// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { type GrantCircumstances, grantScopes, narrowForRefresh } from "@/lib/scopes/grant";
import { serializeScopeSet } from "@/lib/scopes/parse";
import { type ScopeError, scopeErrorCode } from "@/lib/scopes/types";
import { refusal, scopeSet } from "./helpers";

const ehr: GrantCircumstances = {
  flow: "authorization_code",
  launchType: "ehr",
  episodeContext: true,
  userinfo: true,
};
const standalone: GrantCircumstances = {
  flow: "authorization_code",
  launchType: "standalone",
  episodeContext: true,
  userinfo: true,
};
const backend: GrantCircumstances = { flow: "client_credentials" };

function grant(value: string, circumstances: GrantCircumstances) {
  const result = grantScopes(scopeSet(value), circumstances);
  if (!result.ok) throw new Error(`expected a grant: ${result.error.description}`);
  return {
    scope: serializeScopeSet(result.value.granted),
    withheld: result.value.withheld,
    narrowed: result.value.narrowed,
  };
}

function refusedGrant(value: string, circumstances: GrantCircumstances): ScopeError {
  const result = grantScopes(scopeSet(value), circumstances);
  if (result.ok) throw new Error(`expected a refusal for ${value}`);
  return result.error;
}

describe("context rules (whole request)", () => {
  it("refuses patient/ without launch or launch/patient (SMART App Launch 2.2, Standalone apps; S5)", () => {
    const error = refusedGrant("patient/composition-*.r openid", standalone);
    expect(error).toMatchObject({
      kind: "patient-without-launch",
      token: "patient/composition-*.r",
    });
    expect(scopeErrorCode(error)).toBe("invalid_scope");
    expect(error.description).toContain("launch or launch/patient");
  });

  it("refuses an unsupported patient/ scope without a launch scope too", () => {
    expect(refusedGrant("patient/Observation.rs", ehr).kind).toBe("patient-without-launch");
  });

  it("grants patient/ with launch/patient in a standalone launch", () => {
    expect(grant("launch/patient patient/composition-*.r", standalone).scope).toBe(
      "launch/patient patient/composition-*.r",
    );
  });

  it("grants patient/ with launch in an EHR launch", () => {
    expect(grant("launch patient/composition-*.r", ehr).scope).toBe(
      "launch patient/composition-*.r",
    );
  });

  it("refuses launch without the launch parameter as invalid_request (SMART on openEHR, Embedded iFrame Launch)", () => {
    const error = refusedGrant("launch patient/composition-*.r", standalone);
    expect(error.kind).toBe("launch-without-parameter");
    expect(scopeErrorCode(error)).toBe("invalid_request");
  });

  it("refuses system/ at the authorize endpoint", () => {
    const error = refusedGrant("system/aql-*.s", ehr);
    expect(error).toMatchObject({
      kind: "wrong-flow",
      token: "system/aql-*.s",
      flow: "authorization_code",
    });
    expect(scopeErrorCode(error)).toBe("invalid_scope");
  });

  it.each([
    "user/composition-*.r",
    "patient/composition-*.r",
    "patient/Observation.rs",
    "launch",
    "launch/patient",
    "launch/episode",
    "launch/encounter",
    "launch/list?role=https://example.org/a",
    "openid",
    "profile",
    "fhirUser",
    "offline_access",
    "online_access",
  ])(
    "refuses %s in a client credentials request (SMART App Launch 2.2, Backend Services)",
    (value) => {
      const error = refusedGrant(`system/aql-*.s ${value}`, backend);
      expect(error).toMatchObject({ kind: "wrong-flow", token: value, flow: "client_credentials" });
      expect(scopeErrorCode(error)).toBe("invalid_scope");
    },
  );

  it("grants system/ scopes in the client credentials grant", () => {
    expect(grant("system/aql-*.s system/composition-*.cruds", backend).scope).toBe(
      "system/aql-*.s system/composition-*.cruds",
    );
  });
});

describe("scopes left out of the grant (S4)", () => {
  it("leaves out unsupported scopes with their reason, keeping the rest in request order", () => {
    const result = grant(
      "openid fhirUser launch/patient patient/Observation.rs profile __x",
      standalone,
    );
    expect(result.scope).toBe("openid launch/patient profile");
    expect(result.withheld).toEqual([
      { scope: "fhirUser", reason: "fhir-user" },
      { scope: "patient/Observation.rs", reason: "fhir-resource" },
      { scope: "__x", reason: "extension" },
    ]);
  });

  it("grants launch/episode only while context-openehr-episode is advertised", () => {
    expect(grant("launch launch/episode", ehr).scope).toBe("launch launch/episode");
    const off = grant("launch launch/episode", { ...ehr, episodeContext: false });
    expect(off.scope).toBe("launch");
    expect(off.withheld).toEqual([
      { scope: "launch/episode", reason: "episode-context-not-offered" },
    ]);
  });

  it("withholds launch/episode in a standalone launch with no EHR in context (RFC 6749 §3.3)", () => {
    const result = grant("openid launch/episode user/composition-*.r", standalone);
    expect(result.scope).toBe("openid user/composition-*.r");
    expect(result.withheld).toEqual([
      { scope: "launch/episode", reason: "episode-without-ehr-context" },
    ]);
  });

  it("withholds launch/episode when the launch options choose no episode (RFC 6749 §3.3)", () => {
    for (const [circumstances, request] of [
      [ehr, "launch launch/episode"],
      [standalone, "launch/patient launch/episode"],
    ] as const) {
      const result = grant(request, { ...circumstances, noEpisode: true });
      expect(result.scope).not.toContain("launch/episode");
      expect(result.withheld).toEqual([
        { scope: "launch/episode", reason: "episode-declined-by-options" },
      ]);
    }
  });

  it("names the missing capability first when the launcher offers no episode context", () => {
    const result = grant("launch launch/episode", {
      ...ehr,
      episodeContext: false,
      noEpisode: true,
    });
    expect(result.withheld).toEqual([
      { scope: "launch/episode", reason: "episode-context-not-offered" },
    ]);
  });

  it("grants launch/episode with launch/patient in a standalone launch, or with launch in an EHR launch", () => {
    expect(grant("launch/patient launch/episode", standalone).scope).toBe(
      "launch/patient launch/episode",
    );
    expect(grant("launch launch/episode", ehr).withheld).toEqual([]);
  });

  it("names the missing capability first when launch/episode has no EHR and no episode context", () => {
    expect(
      grant("openid launch/episode", { ...standalone, episodeContext: false }).withheld,
    ).toEqual([{ scope: "launch/episode", reason: "episode-context-not-offered" }]);
  });

  it("grants profile only while the UserInfo endpoint is served (OIDC Core §5.4; S7)", () => {
    expect(grant("openid profile", standalone).scope).toBe("openid profile");
    const off = grant("openid profile", { ...standalone, userinfo: false });
    expect(off.scope).toBe("openid");
    expect(off.withheld).toEqual([{ scope: "profile", reason: "profile-not-offered" }]);
  });

  it("grants online_access in an EHR launch only (SMART App Launch 2.2, Refresh access token)", () => {
    expect(grant("launch online_access", ehr).scope).toBe("launch online_access");
    const result = grant("openid online_access", standalone);
    expect(result.scope).toBe("openid");
    expect(result.withheld).toEqual([
      { scope: "online_access", reason: "online-access-needs-ehr-launch" },
    ]);
  });

  it("leaves out an extension scope in the client credentials grant", () => {
    expect(grant("system/aql-*.s __x", backend).withheld).toEqual([
      { scope: "__x", reason: "extension" },
    ]);
  });

  it("grants offline_access and drops online_access when both are asked", () => {
    const result = grant("launch online_access offline_access", ehr);
    expect(result.scope).toBe("launch offline_access");
    expect(result.withheld).toEqual([
      { scope: "online_access", reason: "online-access-with-offline-access" },
    ]);
  });
});

describe("granting against a registration (SMART on openEHR, Scopes)", () => {
  const registered = scopeSet(
    "launch/patient openid user/composition-org.highmed::*.crud user/aql-bp.rs patient/composition-Vital%20signs.r",
  );
  const withRegistration: GrantCircumstances = { ...standalone, registered };

  it("grants a scope a registered scope covers, unchanged", () => {
    const result = grant("launch/patient user/composition-org.highmed::X.r", withRegistration);
    expect(result.scope).toBe("launch/patient user/composition-org.highmed::X.r");
    expect(result.narrowed).toEqual([]);
  });

  it("narrows a wider pattern to the registered one", () => {
    const result = grant("user/composition-*.rs", withRegistration);
    expect(result.scope).toBe("user/composition-org.highmed::*.r");
    expect(result.narrowed).toEqual([
      { requested: "user/composition-*.rs", grantedAs: ["user/composition-org.highmed::*.r"] },
    ]);
  });

  it("narrows the letters of a covered pattern", () => {
    expect(grant("user/aql-bp.cruds", withRegistration).scope).toBe("user/aql-bp.rs");
  });

  it("merges narrowed parts with the same pattern", () => {
    const split = scopeSet("user/aql-*.r user/aql-*.s user/aql-x.c");
    const result = grant("user/aql-*.cruds", { ...standalone, registered: split });
    expect(result.scope).toBe("user/aql-*.rs user/aql-x.c");
  });

  it("leaves out a scope no registered scope intersects", () => {
    const result = grant(
      "launch/patient patient/aql-*.rs user/composition-other::*.r",
      withRegistration,
    );
    expect(result.scope).toBe("launch/patient");
    expect(result.withheld).toEqual([
      { scope: "patient/aql-*.rs", reason: "not-registered" },
      { scope: "user/composition-other::*.r", reason: "not-registered" },
    ]);
  });

  it("leaves out an intersecting pattern with no shared letter", () => {
    expect(grant("user/aql-bp.c", withRegistration).withheld).toEqual([
      { scope: "user/aql-bp.c", reason: "not-registered" },
    ]);
  });

  it("leaves out a non-resource scope the registration does not hold", () => {
    expect(grant("openid profile", withRegistration).withheld).toEqual([
      { scope: "profile", reason: "not-registered" },
    ]);
  });

  it("refuses patient/ scopes when the registration withholds launch/patient (S5, D7 on the grant)", () => {
    const noLaunch = scopeSet("openid patient/composition-*.r");
    const result = grantScopes(scopeSet("launch/patient patient/composition-*.r"), {
      ...standalone,
      registered: noLaunch,
    });
    expect(result).toMatchObject({
      ok: false,
      error: { kind: "patient-without-launch", token: "patient/composition-*.r" },
    });
    expect(!result.ok && scopeErrorCode(result.error)).toBe("invalid_scope");
    expect(!result.ok && result.error.description).toContain("registration");
  });

  it("accepts a grant that keeps launch when launch/patient is withheld", () => {
    const registeredLaunch = scopeSet("launch patient/composition-*.r");
    expect(
      grant("launch launch/patient patient/composition-*.r", {
        ...ehr,
        registered: registeredLaunch,
      }).scope,
    ).toBe("launch patient/composition-*.r");
  });

  it("withholds launch/episode when the registration withholds launch/patient", () => {
    const result = grant("launch/patient launch/episode openid", {
      ...standalone,
      registered: scopeSet("launch/episode openid"),
    });
    expect(result.scope).toBe("openid");
    expect(result.withheld).toEqual([
      { scope: "launch/patient", reason: "not-registered" },
      { scope: "launch/episode", reason: "episode-without-ehr-context" },
    ]);
  });

  it("accepts a grant whose patient/ scopes are all withheld", () => {
    const result = grant("launch/patient patient/aql-*.rs openid", withRegistration);
    expect(result.scope).toBe("launch/patient openid");
  });

  it("removes a duplicate that narrowing produces", () => {
    const result = grant(
      "user/composition-org.highmed::*.r user/composition-*.r",
      withRegistration,
    );
    expect(result.scope).toBe("user/composition-org.highmed::*.r");
  });
});

describe("refresh narrowing (RFC 6749 §6, S6)", () => {
  const original = scopeSet(
    "launch/patient openid offline_access patient/composition-*.crud patient/aql-*.s",
  );

  it("keeps the original grant when the refresh names no scope", () => {
    const result = narrowForRefresh(original, undefined);
    expect(result).toEqual({ ok: true, value: original });
  });

  it("grants a narrower scope the original covers", () => {
    const result = narrowForRefresh(original, scopeSet("patient/composition-Vital%20signs.r"));
    expect(result.ok && serializeScopeSet(result.value)).toBe(
      "patient/composition-Vital%20signs.r",
    );
  });

  it("refuses a scope in another context", () => {
    const result = narrowForRefresh(original, scopeSet("user/aql-*.s"));
    expect(result).toMatchObject({
      ok: false,
      error: { kind: "not-originally-granted", token: "user/aql-*.s" },
    });
    expect(!result.ok && scopeErrorCode(result.error)).toBe("invalid_scope");
  });

  it("refuses a letter the original does not hold", () => {
    expect(narrowForRefresh(original, scopeSet("patient/aql-*.rs")).ok).toBe(false);
  });

  it("refuses a scope that was never granted, even an unsupported one", () => {
    expect(narrowForRefresh(original, scopeSet("profile")).ok).toBe(false);
    expect(narrowForRefresh(original, scopeSet("fhirUser")).ok).toBe(false);
  });
});

describe("error descriptions fit error_description (RFC 6749 §5.2)", () => {
  const allowed = /^[\x20-\x21\x23-\x5b\x5d-\x7e]+$/;
  it.each([
    "",
    " openid",
    'openid "x"',
    "openid é",
    "patient/composition-*.sr",
    "patient/composition-*.read",
    "patient/template-*.r",
    "user/composition-%C3.r",
    "user/composition-Vital%2fsigns.r",
    "user/composition-Problem%2FDiagnosis.r",
    "Launch/patient",
    "user/aql-aql.s",
  ])("the refusal of %j names its problem in allowed characters", (value) => {
    expect(refusal(value).description).toMatch(allowed);
  });

  it("names the token in a grant refusal", () => {
    expect(refusedGrant("system/aql-*.s", ehr).description).toMatch(allowed);
    expect(refusedGrant("launch", standalone).description).toMatch(allowed);
  });
});
