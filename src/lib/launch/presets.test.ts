// SPDX-FileCopyrightText: Cadasto B.V.
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { EHR_1 } from "../../../tests/fixtures/launch-options";
import { grantScopes, parseScope, serializeScopeSet } from "../scopes";
import { toLaunchRequest } from "./form-request";
import { DEFAULT_LAUNCH_FORM_VALUES, type LaunchFormValues } from "./form-values";
import {
  applyPersonAccessPreset,
  matchesPersonAccessPreset,
  PERSON_ACCESS_PRESET,
  PERSON_ACCESS_SCOPE,
  personAccessFieldsOf,
} from "./presets";

const REDIRECT_URI = "https://app.example.test/callback";

const withClient = (values: LaunchFormValues): LaunchFormValues => ({
  ...values,
  clientId: "person-app",
  redirectUris: REDIRECT_URI,
});

describe("the Person access (EHDS) preset", () => {
  it("sets a patient standalone launch of a registered public client with PKCE S256", () => {
    expect(PERSON_ACCESS_PRESET).toEqual({
      launchType: "standalone",
      userType: "patient",
      clientMode: "registered",
      clientType: "public",
      pkce: "s256-required",
      scope: "launch/patient openid profile patient/composition-*.rs patient/aql-*.rs",
      skipLogin: false,
      skipConsent: false,
      simulatedError: "",
    });
  });

  it("registers only read and search patient/ resource scopes (SMART on openEHR, Resource Scopes)", () => {
    const parsed = parseScope(PERSON_ACCESS_SCOPE);
    if (!parsed.ok) throw new Error(parsed.error.description);
    const resources = parsed.value.filter((scope) => scope.kind === "resource");
    expect(resources.map((scope) => scope.scope)).toEqual([
      "patient/composition-*.rs",
      "patient/aql-*.rs",
    ]);
    for (const scope of resources) {
      expect(scope.context).toBe("patient");
      expect(scope.permissions).toEqual(["r", "s"]);
    }
  });

  it("parses every scope as one the launcher offers", () => {
    const parsed = parseScope(PERSON_ACCESS_SCOPE);
    if (!parsed.ok) throw new Error(parsed.error.description);
    expect(parsed.value.map((scope) => scope.kind)).toEqual([
      "launch",
      "identity",
      "identity",
      "resource",
      "resource",
    ]);
  });

  it("keeps the fields it does not set", () => {
    const before: LaunchFormValues = {
      ...DEFAULT_LAUNCH_FORM_VALUES,
      clientId: "person-app",
      redirectUris: REDIRECT_URI,
      ehrIds: EHR_1,
      accessTokenLifetime: "600",
      launchUrl: "https://app.example.test/launch",
    };
    const after = applyPersonAccessPreset(before);
    expect(after.clientId).toBe("person-app");
    expect(after.redirectUris).toBe(REDIRECT_URI);
    expect(after.ehrIds).toBe(EHR_1);
    expect(after.accessTokenLifetime).toBe("600");
    expect(personAccessFieldsOf(after)).toEqual(PERSON_ACCESS_PRESET);
  });

  it("clears a simulated error and shows the sign-in and consent screens", () => {
    const after = applyPersonAccessPreset({
      ...DEFAULT_LAUNCH_FORM_VALUES,
      simulatedError: "token-invalid-client",
      skipLogin: true,
      skipConsent: true,
    });
    expect(after.simulatedError).toBe("");
    expect(after.skipLogin).toBe(false);
    expect(after.skipConsent).toBe(false);
  });

  it("is undone by putting back the fields it set", () => {
    const before: LaunchFormValues = {
      ...DEFAULT_LAUNCH_FORM_VALUES,
      launchType: "ehr",
      scope: "launch user/composition-*.cruds",
      skipConsent: true,
    };
    const undone = { ...applyPersonAccessPreset(before), ...personAccessFieldsOf(before) };
    expect(undone).toEqual(before);
  });

  it("encodes launch options the launcher accepts, once the client id and redirect URI are set", () => {
    const request = toLaunchRequest(
      withClient(applyPersonAccessPreset(DEFAULT_LAUNCH_FORM_VALUES)),
    );
    if (!request.ok) throw new Error(JSON.stringify(request.error));
    expect(request.value.options).toMatchObject({
      launchType: "standalone",
      userType: "patient",
      practitionerIds: [],
      skipLogin: false,
      skipConsent: false,
      pkce: "s256-required",
      client: {
        mode: "registered",
        clientId: "person-app",
        scope: PERSON_ACCESS_SCOPE,
        redirectUris: [REDIRECT_URI],
        auth: { type: "public" },
      },
    });
    expect(request.value.options).not.toHaveProperty("simulatedError");
    expect(request.value.context).toBeUndefined();
  });

  it("names the client id and the redirect URIs as missing until they are entered", () => {
    const request = toLaunchRequest(applyPersonAccessPreset(DEFAULT_LAUNCH_FORM_VALUES));
    expect(request.ok).toBe(false);
    if (request.ok) return;
    expect(request.error.map((issue) => issue.field)).toEqual(["clientId", "redirectUris"]);
  });

  it("leaves a write scope the app asks for out of the grant (RFC 6749 §3.3)", () => {
    const registered = parseScope(PERSON_ACCESS_SCOPE);
    const requested = parseScope(
      "launch/patient openid profile patient/composition-*.crus patient/aql-*.rs",
    );
    if (!registered.ok || !requested.ok) throw new Error("the scopes must parse");
    const grant = grantScopes(requested.value, {
      flow: "authorization_code",
      launchType: "standalone",
      episodeContext: true,
      userinfo: true,
      registered: registered.value,
    });
    if (!grant.ok) throw new Error(grant.error.description);
    expect(serializeScopeSet(grant.value.granted)).toBe(
      "launch/patient openid profile patient/composition-*.rs patient/aql-*.rs",
    );
  });

  describe("matchesPersonAccessPreset", () => {
    it("is false for an empty form", () => {
      expect(matchesPersonAccessPreset(DEFAULT_LAUNCH_FORM_VALUES)).toBe(false);
    });

    it("is true once the preset is applied", () => {
      expect(matchesPersonAccessPreset(applyPersonAccessPreset(DEFAULT_LAUNCH_FORM_VALUES))).toBe(
        true,
      );
    });

    it("compares the scopes as a set of tokens", () => {
      const values = {
        ...applyPersonAccessPreset(DEFAULT_LAUNCH_FORM_VALUES),
        scope: " patient/aql-*.rs  launch/patient profile openid patient/composition-*.rs ",
      };
      expect(matchesPersonAccessPreset(values)).toBe(true);
    });

    it("is false once a field the preset sets changes", () => {
      const applied = applyPersonAccessPreset(DEFAULT_LAUNCH_FORM_VALUES);
      expect(matchesPersonAccessPreset({ ...applied, skipLogin: true })).toBe(false);
      expect(
        matchesPersonAccessPreset({ ...applied, scope: `${PERSON_ACCESS_SCOPE} offline_access` }),
      ).toBe(false);
    });
  });
});
